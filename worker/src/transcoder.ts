import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs/promises';
import { determineDimensions, getAbrLadder, buildMasterPlaylist, type LadderVariant, type VideoDimensions } from './ladder.js';

export interface ProbeResult {
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  dimensions: VideoDimensions;
}

export interface TranscodeResult {
  outputDir: string;
  masterPlaylistPath: string;
  posterPath: string;
  duration: number;
  hasAudio: boolean;
  dimensions: VideoDimensions;
  variants: LadderVariant[];
}

const CANDIDATE_FONT_FILES = [
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
  '/usr/share/fonts/dejavu/DejaVuSans.ttf',
];

let cachedFontFile: string | null | undefined;

async function resolveWatermarkFontFile(): Promise<string | null> {
  if (cachedFontFile !== undefined) return cachedFontFile;
  const envFont = process.env.FFMPEG_FONT_FILE?.trim();
  const candidates = envFont ? [envFont, ...CANDIDATE_FONT_FILES] : CANDIDATE_FONT_FILES;
  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      cachedFontFile = candidate;
      return candidate;
    } catch {
      // Try next font candidate
    }
  }
  cachedFontFile = null;
  return null;
}

export function sanitizeWatermarkHandle(handle?: string | null): string {
  const clean = (handle || '').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 24);
  return clean ? `pulse.video/@${clean}` : 'pulse.video';
}

export function buildShareScaleFilter(isPortrait: boolean): string {
  const w = isPortrait ? 360 : 640;
  const h = isPortrait ? 640 : 360;
  return `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2`;
}

export function buildShareWatermarkFilter(
  isPortrait: boolean,
  creatorHandle?: string | null,
  fontFile?: string | null
): string {
  const label = sanitizeWatermarkHandle(creatorHandle);
  const scale = buildShareScaleFilter(isPortrait);
  const escapedFont = fontFile ? fontFile.replace(/\\/g, '/').replace(/:/g, '\\:') : null;
  const fontOpt = escapedFont ? `:fontfile='${escapedFont}'` : '';
  const drawtext = `drawtext=text='${label}'${fontOpt}:fontcolor=white@0.85:fontsize=16:box=1:boxcolor=black@0.45:boxborderw=6:x=w-tw-12:y=h-th-14`;
  return `${scale},${drawtext}`;
}

export class Transcoder {
  private activeProcesses = new Set<ChildProcess>();

  constructor(
    private ffmpegPath: string = 'ffmpeg',
    private ffprobePath: string = 'ffprobe',
    private probeTimeoutMs: number = 30_000,
    private ffmpegTimeoutMs: number = 10 * 60_000
  ) {}

  /**
   * Terminates all currently spawned ffmpeg/ffprobe child processes cleanly.
   */
  abortAll(): void {
    for (const proc of this.activeProcesses) {
      try {
        proc.kill('SIGTERM');
      } catch {
        // Ignore already-exited processes
      }
    }
  }

  /**
   * Probe input video with ffprobe to determine duration, width, height.
   */
  async probe(inputPath: string, signal?: AbortSignal): Promise<ProbeResult> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        return reject(new Error('ffprobe aborted before start'));
      }

      const args = [
        '-v', 'error',
        '-show_entries', 'format=duration:stream=width,height,codec_type',
        '-of', 'json',
        inputPath,
      ];

      const proc = spawn(this.ffprobePath, args);
      this.activeProcesses.add(proc);
      let stdout = '';
      let stderr = '';
      let settled = false;
      let timedOut = false;

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        this.activeProcesses.delete(proc);
        fn();
      };

      const onAbort = () => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // Ignore
        }
        finish(() => reject(new Error('ffprobe aborted')));
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      const timer = setTimeout(() => {
        timedOut = true;
        try {
          proc.kill('SIGKILL');
        } catch {
          // Ignore
        }
        finish(() => reject(new Error(`ffprobe timed out after ${this.probeTimeoutMs}ms`)));
      }, this.probeTimeoutMs);

      proc.stdout.on('data', (d) => { stdout += d.toString(); });
      proc.stderr.on('data', (d) => { stderr += d.toString(); });

      proc.on('close', (code, exitSignal) => {
        if (timedOut) return;
        if (code !== 0) {
          const reason = exitSignal ? `signal ${exitSignal}` : `exit code ${code}`;
          return finish(() => reject(new Error(`ffprobe failed with ${reason}: ${stderr}`)));
        }

        try {
          const data = JSON.parse(stdout);
          const format = data.format || {};
          const rawDuration = parseFloat(String(format.duration ?? '0'));
          const duration = Number.isFinite(rawDuration) && rawDuration > 0
            ? Math.max(1, Math.round(rawDuration))
            : 1;
          const streams = (data.streams || []) as Array<{ codec_type: string; width?: number | string; height?: number | string }>;
          const videoStream = streams.find((s) => s.codec_type === 'video');
          const hasAudio = streams.some((s) => s.codec_type === 'audio');

          if (!videoStream || !videoStream.width || !videoStream.height) {
            return finish(() => reject(new Error('Input file does not contain a valid video stream')));
          }

          const width = parseInt(String(videoStream.width), 10);
          const height = parseInt(String(videoStream.height), 10);
          if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
            return finish(() => reject(new Error('Input file has invalid video dimensions')));
          }
          const dimensions = determineDimensions(width, height);

          finish(() => resolve({ duration, width, height, hasAudio, dimensions }));
        } catch (err) {
          finish(() => reject(new Error(`Failed to parse ffprobe output: ${(err as Error).message}`)));
        }
      });

      proc.on('error', (err) => {
        finish(() => reject(err));
      });
    });
  }

  /**
   * Extract a high-quality WebP thumbnail poster at 1 second (or 0.5s if video is short)
   */
  async extractPoster(inputPath: string, outputPath: string, duration: number): Promise<string> {
    const seekTime = duration > 2 ? '00:00:01' : '00:00:00.5';

    const args = [
      '-y',
      '-ss', seekTime,
      '-i', inputPath,
      '-vframes', '1',
      '-vf', 'scale=720:-1:flags=lanczos',
      '-c:v', 'libwebp',
      '-quality', '85',
      outputPath,
    ];

    await this.runProcess(this.ffmpegPath, args, 'Poster extraction');
    return outputPath;
  }

  /**
   * Transcode a single ABR variant into 2-second HLS segments
   */
  async transcodeVariant(
    inputPath: string,
    variantDir: string,
    variant: LadderVariant,
    hasAudio = true,
    signal?: AbortSignal
  ): Promise<void> {
    await fs.mkdir(variantDir, { recursive: true });
    const playlistPath = path.join(variantDir, 'index.m3u8');
    const segmentPattern = path.join(variantDir, 'seg_%03d.ts');

    const scaleFilter = `scale=${variant.width}:${variant.height}:force_original_aspect_ratio=decrease,pad=${variant.width}:${variant.height}:(ow-iw)/2:(oh-ih)/2`;
    const audioArgs = hasAudio
      ? ['-c:a', 'aac', '-b:a', variant.audioBitrate, '-ar', '44100']
      : ['-an'];

    const args = [
      '-y',
      '-i', inputPath,
      '-vf', scaleFilter,
      '-c:v', 'libx264',
      '-profile:v', variant.h264Profile,
      '-preset', 'fast',
      '-b:v', variant.videoBitrate,
      '-maxrate', variant.maxRate,
      '-bufsize', variant.bufSize,
      '-g', '60',
      '-keyint_min', '60',
      '-sc_threshold', '0',
      ...audioArgs,
      '-hls_time', '2',
      '-hls_playlist_type', 'vod',
      '-hls_flags', 'independent_segments',
      '-hls_segment_filename', segmentPattern,
      playlistPath,
    ];

    await this.runProcess(this.ffmpegPath, args, `Transcode ${variant.name}`, signal);
  }

  /**
   * Generate a lightweight 360p H.264 Baseline MP4 with corner watermark for WhatsApp sharing.
   * Must ONLY be called for non-private videos (`visibility !== 'private'`).
   */
  async transcodeShareMp4(
    inputPath: string,
    outputPath: string,
    isPortrait: boolean,
    creatorHandle?: string | null,
    hasAudio = true
  ): Promise<string> {
    const fontFile = await resolveWatermarkFontFile();
    const audioArgs = hasAudio
      ? ['-c:a', 'aac', '-b:a', '64k', '-ar', '44100']
      : ['-an'];
    const buildArgs = (vf: string) => [
      '-y',
      '-i', inputPath,
      '-vf', vf,
      '-c:v', 'libx264',
      '-profile:v', 'baseline',
      '-level', '3.0',
      '-pix_fmt', 'yuv420p',
      '-preset', 'fast',
      '-b:v', '450k',
      '-maxrate', '600k',
      '-bufsize', '900k',
      ...audioArgs,
      '-movflags', '+faststart',
      outputPath,
    ];

    const watermarkFilter = buildShareWatermarkFilter(isPortrait, creatorHandle, fontFile);
    try {
      await this.runProcess(this.ffmpegPath, buildArgs(watermarkFilter), 'Share MP4 transcode');
    } catch (err) {
      const msg = (err as Error).message.toLowerCase();
      if (!msg.includes('font') && !msg.includes('drawtext')) {
        throw err;
      }
      // Minimal containers without fontconfig or default fonts can fail drawtext; retry with scale-only fallback
      const fallbackFilter = buildShareScaleFilter(isPortrait);
      await this.runProcess(this.ffmpegPath, buildArgs(fallbackFilter), 'Share MP4 fallback transcode');
    }
    return outputPath;
  }

  /**
   * Complete multi-bitrate pipeline:
   * 1. Probe source dimensions and duration
   * 2. Extract WebP poster
   * 3. Transcode 240p, 360p, 480p, 720p HLS variants with 2s segments
   * 4. Generate master.m3u8
   */
  async processVideo(inputPath: string, outputDir: string): Promise<TranscodeResult> {
    await fs.mkdir(outputDir, { recursive: true });

    // 1. Probe input
    const probe = await this.probe(inputPath);
    const variants = getAbrLadder(probe.dimensions.isPortrait);

    // 2. Extract poster
    const posterPath = path.join(outputDir, 'poster.webp');
    await this.extractPoster(inputPath, posterPath, probe.duration);

    // 3. Transcode variants in parallel; abort sibling ffmpeg processes if any variant fails
    const variantAbort = new AbortController();
    let firstError: unknown = null;
    const results = await Promise.allSettled(
      variants.map((variant) => {
        const variantDir = path.join(outputDir, variant.name);
        return this.transcodeVariant(inputPath, variantDir, variant, probe.hasAudio, variantAbort.signal).catch((err) => {
          if (!firstError) {
            firstError = err;
            variantAbort.abort();
          }
          throw err;
        });
      })
    );
    if (firstError) {
      throw firstError;
    }
    const rejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (rejected) {
      throw rejected.reason;
    }

    // 4. Generate master.m3u8
    const masterPlaylistContent = buildMasterPlaylist(variants, probe.hasAudio);
    const masterPlaylistPath = path.join(outputDir, 'master.m3u8');
    await fs.writeFile(masterPlaylistPath, masterPlaylistContent, 'utf-8');

    return {
      outputDir,
      masterPlaylistPath,
      posterPath,
      duration: probe.duration,
      hasAudio: probe.hasAudio,
      dimensions: probe.dimensions,
      variants,
    };
  }

  private runProcess(cmd: string, args: string[], stepName: string, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        return reject(new Error(`${stepName} aborted before start`));
      }

      const proc = spawn(cmd, args);
      this.activeProcesses.add(proc);
      let stderr = '';
      let settled = false;
      let timedOut = false;

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        this.activeProcesses.delete(proc);
        fn();
      };

      const onAbort = () => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // Ignore
        }
        finish(() => reject(new Error(`${stepName} aborted`)));
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      const timer = setTimeout(() => {
        timedOut = true;
        try {
          proc.kill('SIGKILL');
        } catch {
          // Ignore
        }
        finish(() => reject(new Error(`${stepName} timed out after ${this.ffmpegTimeoutMs}ms`)));
      }, this.ffmpegTimeoutMs);

      proc.stderr.on('data', (d) => {
        stderr += d.toString();
      });

      proc.on('close', (code, exitSignal) => {
        if (timedOut) return;
        if (code === 0) {
          finish(() => resolve());
        } else {
          // Keep last 8 lines of stderr for clean diagnostics
          const lastLines = stderr.trim().split('\n').slice(-8).join('\n');
          const reason = exitSignal ? `signal ${exitSignal}` : `exit code ${code}`;
          finish(() => reject(new Error(`${stepName} failed with ${reason}:\n${lastLines}`)));
        }
      });

      proc.on('error', (err) => {
        finish(() => reject(new Error(`${stepName} process error: ${err.message}`)));
      });
    });
  }
}
