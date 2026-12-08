import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';

export interface StorageUrls {
  masterM3u8Url: string;
  posterUrl: string;
  cdnMasterM3u8Url?: string;
  cdnPosterUrl?: string;
}

export class StorageService {
  private supabase: SupabaseClient;
  private bucket: string;
  private cdnBaseUrl?: string;

  constructor(supabaseUrl: string, supabaseServiceRoleKey: string, bucket: string, cdnBaseUrl?: string) {
    this.supabase = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: { persistSession: false },
    });
    this.bucket = bucket;
    this.cdnBaseUrl = cdnBaseUrl;
  }

  /**
   * Downloads raw source video to a local path.
   * Supports either full HTTP/HTTPS URL or bucket-relative storage path.
   */
  async downloadRawVideo(sourceUrlOrPath: string, destinationPath: string): Promise<void> {
    if (sourceUrlOrPath.startsWith('http://') || sourceUrlOrPath.startsWith('https://')) {
      const response = await fetch(sourceUrlOrPath);
      if (!response.ok || !response.body) {
        throw new Error(`Failed to download raw video from ${sourceUrlOrPath}: HTTP ${response.status}`);
      }
      const fileStream = createWriteStream(destinationPath);
      await pipeline(response.body, fileStream);
      const stat = await fs.stat(destinationPath);
      if (stat.size <= 0) {
        throw new Error(`Downloaded raw video from ${sourceUrlOrPath} is empty (0 bytes)`);
      }
      return;
    }

    // Supabase storage path
    const { data, error } = await this.supabase.storage.from(this.bucket).download(sourceUrlOrPath);
    if (error || !data) {
      throw new Error(`Failed to download from Supabase storage (${sourceUrlOrPath}): ${error?.message}`);
    }

    const buffer = Buffer.from(await data.arrayBuffer());
    if (buffer.length <= 0) {
      throw new Error(`Downloaded raw video from Supabase storage (${sourceUrlOrPath}) is empty (0 bytes)`);
    }
    await fs.writeFile(destinationPath, buffer);
  }

  /**
   * Uploads all transcoded artifacts (master playlist, variant playlists, segments, poster)
   * to Supabase Storage.
   */
  async uploadTranscodedAssets(
    videoId: string,
    outputDir: string,
    visibility?: 'public' | 'private'
  ): Promise<StorageUrls> {
    const isPrivate = visibility === 'private';
    const files = await this.collectFilesRecursively(outputDir);

    for (const file of files) {
      const relativePath = path.relative(outputDir, file).replace(/\\/g, '/');
      const storageKey = isPrivate
        ? `restricted/${videoId}/${relativePath}`
        : `transcoded/${videoId}/${relativePath}`;
      const contentType = this.getContentType(file);
      const fileBuffer = await fs.readFile(file);

      const { error } = await this.supabase.storage
        .from(this.bucket)
        .upload(storageKey, fileBuffer, {
          contentType,
          upsert: true,
          cacheControl: '31536000', // 1 year immutable cache for HLS segments
        });

      if (error) {
        throw new Error(`Failed to upload ${storageKey} to storage: ${error.message}`);
      }
    }

    const masterKey = isPrivate ? `restricted/${videoId}/master.m3u8` : `transcoded/${videoId}/master.m3u8`;
    const posterKey = isPrivate ? `restricted/${videoId}/poster.webp` : `transcoded/${videoId}/poster.webp`;

    if (isPrivate) {
      // Store canonical non-public object paths for private records; do not expose public or CDN URLs
      return {
        masterM3u8Url: masterKey,
        posterUrl: posterKey,
      };
    }

    // Get public URL for master playlist and poster
    const { data: masterData } = this.supabase.storage.from(this.bucket).getPublicUrl(masterKey);
    const { data: posterData } = this.supabase.storage.from(this.bucket).getPublicUrl(posterKey);

    const masterM3u8Url = masterData.publicUrl;
    const posterUrl = posterData.publicUrl;

    const urls: StorageUrls = {
      masterM3u8Url,
      posterUrl,
    };

    if (this.cdnBaseUrl) {
      urls.cdnMasterM3u8Url = `${this.cdnBaseUrl}/${masterKey}`;
      urls.cdnPosterUrl = `${this.cdnBaseUrl}/${posterKey}`;
    }

    return urls;
  }

  /**
   * Uploads a watermarked 360p MP4 to `share/<videoId>.mp4` for WhatsApp sharing (non-private videos only).
   */
  async uploadShareMp4(videoId: string, shareMp4Path: string): Promise<string> {
    const storageKey = `share/${videoId}.mp4`;
    const fileBuffer = await fs.readFile(shareMp4Path);

    const { error } = await this.supabase.storage
      .from(this.bucket)
      .upload(storageKey, fileBuffer, {
        contentType: 'video/mp4',
        upsert: true,
        cacheControl: '31536000',
      });

    if (error) {
      throw new Error(`Failed to upload ${storageKey} to storage: ${error.message}`);
    }

    if (this.cdnBaseUrl) {
      return `${this.cdnBaseUrl}/${storageKey}`;
    }

    const { data } = this.supabase.storage.from(this.bucket).getPublicUrl(storageKey);
    return data.publicUrl;
  }

  private async collectFilesRecursively(dir: string): Promise<string[]> {
    const results: string[] = [];
    const entries = await fs.readdir(dir, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const subFiles = await this.collectFilesRecursively(fullPath);
        results.push(...subFiles);
      } else {
        results.push(fullPath);
      }
    }

    return results;
  }

  private getContentType(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();
    switch (ext) {
      case '.m3u8':
        return 'application/vnd.apple.mpegurl';
      case '.ts':
        return 'video/mp2t';
      case '.webp':
        return 'image/webp';
      case '.mp4':
        return 'video/mp4';
      default:
        return 'application/octet-stream';
    }
  }
}
