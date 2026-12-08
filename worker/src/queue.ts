import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import path from 'node:path';
import fs from 'node:fs/promises';
import { Transcoder } from './transcoder.js';
import { StorageService } from './storage.js';
import type { WorkerConfig } from './config.js';

export interface VideoRecord {
  id: string;
  title: string;
  video_url: string;
  raw_video_url?: string | null;
  thumbnail_url?: string | null;
  uploader_id?: string | null;
  media_type?: 'video' | 'carousel';
  publish_at?: string | null;
  status: string;
  attempt_count?: number;
  visibility?: 'public' | 'private';
}

export class JobQueue {
  private supabase: SupabaseClient;
  private transcoder: Transcoder;
  private storage: StorageService;
  private activeJobs = new Set<string>();
  private ticking = false;
  private lastScoreRefreshAt = 0;
  private readonly scoreRefreshIntervalMs = 5 * 60 * 1000; // 5 minutes

  constructor(private config: WorkerConfig) {
    this.supabase = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
      auth: { persistSession: false },
    });
    this.transcoder = new Transcoder(config.ffmpegPath, config.ffprobePath);
    this.storage = new StorageService(
      config.supabaseUrl,
      config.supabaseServiceRoleKey,
      config.storageBucket,
      config.cdnBaseUrl
    );
  }

  /**
   * Atomically claims the next available video job using PostgreSQL FOR UPDATE SKIP LOCKED
   * via the claim_video_job RPC, with an atomic fallback for direct query environments.
   */
  async claimNextJob(): Promise<VideoRecord | null> {
    try {
      // 1. Attempt atomic RPC claim (safe against race conditions across distributed workers)
      const { data: rpcData, error: rpcError } = await this.supabase.rpc('claim_video_job', {
        p_worker_id: this.config.workerId,
      });

      if (!rpcError && rpcData && Array.isArray(rpcData) && rpcData.length > 0) {
        return rpcData[0] as VideoRecord;
      }
    } catch {
      // Fall through to atomic fallback query below
    }

    // 2. Atomic fallback: select one candidate video (never carousels), then update with strict status check & select()
    try {
      const { data: candidate } = await this.supabase
        .from('videos')
        .select('id, title, video_url, raw_video_url, thumbnail_url, uploader_id, media_type, publish_at, status, attempt_count, visibility')
        .eq('status', 'uploaded')
        .neq('media_type', 'carousel')
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();

      if (!candidate || (candidate as VideoRecord).media_type === 'carousel') return null;

      const { data: claimed, error: claimError } = await this.supabase
        .from('videos')
        .update({
          status: 'processing',
          locked_by: this.config.workerId,
          locked_at: new Date().toISOString(),
          heartbeat_at: new Date().toISOString(),
          error_message: null,
        })
        .eq('id', candidate.id)
        .eq('status', 'uploaded')
        .select('id, title, video_url, raw_video_url, thumbnail_url, uploader_id, media_type, publish_at, status, visibility');

      if (claimError || !claimed || claimed.length === 0) {
        // Lost race to another worker
        return null;
      }

      return claimed[0] as VideoRecord;
    } catch (err) {
      console.error(`[${this.config.workerId}] Error claiming job:`, err);
      return null;
    }
  }

  /**
   * Process a single video record through the pipeline with heartbeats and lease management
   */
  async processJob(job: VideoRecord): Promise<void> {
    const videoId = job.id;
    console.log(`[${this.config.workerId}] Processing job for video: ${videoId} ("${job.title}")`);

    const jobTempDir = path.join(this.config.tempDir, videoId);
    const rawSource = job.raw_video_url || job.video_url;
    const rawExtMatch = rawSource.split('?')[0].match(/\.(mp4|webm|mov)$/i);
    const sourceExt = rawExtMatch ? `.${rawExtMatch[1].toLowerCase()}` : '.mp4';
    const sourceFilePath = path.join(jobTempDir, `source${sourceExt}`);
    const outputDir = path.join(jobTempDir, 'hls_output');

    // Start background heartbeat every 20 seconds so worker lease never expires
    const heartbeatTimer = setInterval(async () => {
      try {
        await this.supabase.rpc('heartbeat_video_job', {
          p_video_id: videoId,
          p_worker_id: this.config.workerId,
        });
      } catch {
        // Fallback update
        await this.supabase
          .from('videos')
          .update({ heartbeat_at: new Date().toISOString() })
          .eq('id', videoId)
          .eq('locked_by', this.config.workerId);
      }
    }, 20_000);

    try {
      await fs.mkdir(jobTempDir, { recursive: true });

      console.log(`[${this.config.workerId}] Downloading raw source from ${rawSource}...`);
      await this.storage.downloadRawVideo(rawSource, sourceFilePath);

      console.log(`[${this.config.workerId}] Transcoding video into 240p, 360p, 480p, 720p ABR ladder in parallel...`);
      const transcodeResult = await this.transcoder.processVideo(sourceFilePath, outputDir);

      console.log(`[${this.config.workerId}] Uploading HLS segments and poster to storage...`);
      const urls = await this.storage.uploadTranscodedAssets(videoId, outputDir, job.visibility);

      const finalMasterUrl = urls.cdnMasterM3u8Url || urls.masterM3u8Url;
      const finalPosterUrl = urls.cdnPosterUrl || urls.posterUrl;
      const resolutionNames = transcodeResult.variants.map((v) => v.name);
      const isScheduledFuture = Boolean(
        job.publish_at && new Date(job.publish_at).getTime() > Date.now()
      );
      const shouldActivate = job.visibility !== 'private' && !isScheduledFuture;
      const hasCustomThumbnail = Boolean(job.thumbnail_url && job.thumbnail_url.trim().length > 0);

      // Privacy Gate: generate watermarked 360p share.mp4 ONLY for non-private videos
      let shareMp4Url: string | null = null;
      if (job.visibility !== 'private') {
        try {
          let creatorHandle: string | null = null;
          if (job.uploader_id) {
            const { data: prof } = await this.supabase
              .from('profiles')
              .select('display_name')
              .eq('id', job.uploader_id)
              .maybeSingle();
            creatorHandle = prof?.display_name ?? null;
          }
          const shareMp4Path = path.join(jobTempDir, 'share.mp4');
          await this.transcoder.transcodeShareMp4(
            sourceFilePath,
            shareMp4Path,
            transcodeResult.dimensions.isPortrait,
            creatorHandle,
            transcodeResult.hasAudio ?? true
          );
          shareMp4Url = await this.storage.uploadShareMp4(videoId, shareMp4Path);
        } catch (shareErr) {
          console.warn(
            `[${this.config.workerId}] Optional share.mp4 skipped for ${videoId}:`,
            (shareErr as Error).message
          );
        }
      }

      console.log(`[${this.config.workerId}] Transcoding succeeded! Final master URL: ${finalMasterUrl}`);

      // 4. Update transcoded metadata cleanly, guarded by locked_by so a stale worker cannot clobber a reclaimed job
      const { error: updateError } = await this.supabase
        .from('videos')
        .update({
          status: 'published',
          is_active: shouldActivate,
          video_url: finalMasterUrl,
          hls_master_url: finalMasterUrl,
          share_mp4_url: shareMp4Url,
          ...(!hasCustomThumbnail ? { thumbnail_url: finalPosterUrl } : {}),
          duration_seconds: transcodeResult.duration,
          resolutions: resolutionNames,
          aspect_ratio: transcodeResult.dimensions.aspectRatio,
          error_message: null,
          locked_by: null,
          locked_at: null,
          heartbeat_at: null,
        })
        .eq('id', videoId)
        .eq('locked_by', this.config.workerId);

      if (updateError) {
        throw new Error(`Failed to update video record to 'published': ${updateError.message}`);
      }

      console.log(`[${this.config.workerId}] Video ${videoId} published LIVE (active=${shouldActivate}).`);
    } catch (err) {
      const errMsg = (err as Error).message || 'Unknown transcoding error';
      console.error(`[${this.config.workerId}] Transcoding failed for ${videoId}:`, errMsg);

      const wasAlreadyPublished = job.status === 'published';
      try {
        const { error: failError } = await this.supabase
          .from('videos')
          .update({
            status: wasAlreadyPublished ? 'published' : 'failed',
            error_message: errMsg.slice(0, 500),
            locked_by: null,
            locked_at: null,
            heartbeat_at: null,
          })
          .eq('id', videoId)
          .eq('locked_by', this.config.workerId);
        if (failError) {
          console.error(`[${this.config.workerId}] Failed to record failure status for ${videoId}:`, failError.message);
        }
      } catch (failErr) {
        console.error(`[${this.config.workerId}] Exception recording failure status for ${videoId}:`, failErr);
      }
    } finally {
      clearInterval(heartbeatTimer);
      // Clean up temporary working directory
      await fs.rm(jobTempDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * Refreshes Bayesian quality_score and time-decayed trending_score on active videos
   * every 5 minutes using idle ARM worker cycles.
   */
  async refreshFeedScoresIfDue(): Promise<void> {
    const now = Date.now();
    if (now - this.lastScoreRefreshAt < this.scoreRefreshIntervalMs) {
      return;
    }
    this.lastScoreRefreshAt = now;
    try {
      const { error } = await this.supabase.rpc('refresh_video_ranking_scores');
      if (error) {
        console.warn(`[${this.config.workerId}] Feed score refresh skipped:`, error.message);
      }
      await this.supabase.rpc('publish_due_scheduled_videos').then(() => {}, () => {});
      if (this.config.enableAutoTriage) {
        await this.supabase.rpc('run_automated_content_triage', { p_limit: 50 }).then(() => {}, () => {});
      }
    } catch (err) {
      console.warn(`[${this.config.workerId}] Feed score refresh error:`, err);
    }
  }

  /**
   * Aborts running ffmpeg processes so active jobs clean up temp directories and release DB locks.
   */
  async shutdown(waitMs = 3000): Promise<void> {
    this.transcoder.abortAll();
    const deadline = Date.now() + waitMs;
    while (this.activeJobs.size > 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  /**
   * Main poll loop tick supporting bounded worker concurrency with re-entrancy protection
   */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      void this.refreshFeedScoresIfDue();

      const availableSlots = this.config.concurrency - this.activeJobs.size;
      if (availableSlots <= 0) return;

      for (let i = 0; i < availableSlots; i++) {
        const job = await this.claimNextJob();
        if (!job) break;
        if (this.activeJobs.has(job.id)) continue;

        this.activeJobs.add(job.id);
        this.processJob(job)
          .catch((err) => {
            console.error(`[${this.config.workerId}] Unhandled job error for ${job.id}:`, err);
          })
          .finally(() => {
            this.activeJobs.delete(job.id);
          });
      }
    } finally {
      this.ticking = false;
    }
  }
}
