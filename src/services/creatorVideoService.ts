import { supabase } from '@/services/supabase';
import type { CarouselSlide, VideoVisibility } from '@/types';

/**
 * Extracts storage object path from a canonical path or full Supabase URL.
 */
export function extractStoragePath(raw: string | null | undefined, bucket = 'videos'): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
    return trimmed.replace(/^\/+/, '');
  }

  const markers = [
    `/storage/v1/object/public/${bucket}/`,
    `/storage/v1/object/sign/${bucket}/`,
    `/storage/v1/object/${bucket}/`,
  ];

  for (const marker of markers) {
    const idx = trimmed.indexOf(marker);
    if (idx !== -1) {
      const remainder = trimmed.slice(idx + marker.length);
      return remainder.split('?')[0];
    }
  }

  return null;
}

/**
 * Changes visibility of a creator's own video ('public', 'age_restricted', or 'private').
 * Setting to 'private' sets is_active: false so it is immediately hidden from public feeds and searches.
 * Setting to 'public' or 'age_restricted' sets is_active: true to restore public discoverability.
 */
export async function setVideoVisibility(
  videoId: string,
  visibility: VideoVisibility
): Promise<void> {
  const isPrivate = visibility === 'private';
  const { error } = await supabase
    .from('videos')
    .update({
      visibility,
      is_active: !isPrivate,
    })
    .eq('id', videoId);

  if (error) {
    throw new Error(`Failed to update video visibility: ${error.message}`);
  }
}

/**
 * Enables or disables viewer comments on a creator's own video.
 */
export async function setVideoCommentsEnabled(
  videoId: string,
  commentsEnabled: boolean
): Promise<void> {
  const { error } = await supabase
    .from('videos')
    .update({ comments_enabled: commentsEnabled })
    .eq('id', videoId);

  if (error) {
    throw new Error(`Failed to update comment settings: ${error.message}`);
  }
}

/**
 * Pins or unpins a top-level comment on a creator's own video.
 */
export async function setPinnedComment(
  videoId: string,
  commentId: string | null
): Promise<void> {
  const { error } = await supabase
    .from('videos')
    .update({ pinned_comment_id: commentId })
    .eq('id', videoId);

  if (error) {
    throw new Error(`Failed to update pinned comment: ${error.message}`);
  }
}

/**
 * Updates video title, description, and re-derives hashtags.
 */
export async function updateVideoDetails(
  videoId: string,
  fields: { title: string; description?: string | null }
): Promise<{ title: string; description: string | null; tags: string[] }> {
  const cleanTitle = fields.title.trim();
  if (!cleanTitle) {
    throw new Error('Title cannot be empty');
  }

  const cleanDesc = fields.description?.trim() || null;
  const tags = [
    ...new Set([
      ...(cleanTitle.match(/#[\p{L}\p{N}_]+/gu) ?? []),
      ...((cleanDesc ?? '').match(/#[\p{L}\p{N}_]+/gu) ?? []),
    ].map((tag) => tag.replace(/^#/, '').toLowerCase())),
  ];

  const { error } = await supabase
    .from('videos')
    .update({
      title: cleanTitle,
      description: cleanDesc,
      tags,
    })
    .eq('id', videoId);

  if (error) {
    throw new Error(`Failed to update video details: ${error.message}`);
  }

  return { title: cleanTitle, description: cleanDesc, tags };
}

/**
 * Sets or clears a WebVTT captions URL on a creator's own video.
 */
export async function setVideoCaptionsUrl(
  videoId: string,
  captionsUrl: string | null
): Promise<void> {
  const { error } = await supabase
    .from('videos')
    .update({ captions_url: captionsUrl })
    .eq('id', videoId);

  if (error) {
    throw new Error(`Failed to update captions: ${error.message}`);
  }
}

/**
 * Publishes a scheduled post immediately by clearing `publish_at` and activating non-private posts.
 */
export async function publishScheduledVideoNow(
  videoId: string,
  visibility: VideoVisibility = 'public'
): Promise<void> {
  const { error } = await supabase
    .from('videos')
    .update({
      publish_at: null,
      is_active: visibility !== 'private',
    })
    .eq('id', videoId);

  if (error) {
    throw new Error(`Failed to publish scheduled post: ${error.message}`);
  }
}

/**
 * Permanently deletes a creator's video/carousel and removes all stored media assets.
 */
export async function deleteVideoAsCreator(
  video: {
    id: string;
    video_url?: string | null;
    thumbnail_url?: string | null;
    share_mp4_url?: string | null;
    captions_url?: string | null;
    carousel_images?: CarouselSlide[] | null;
  }
): Promise<void> {
  const { error: dbError } = await supabase
    .from('videos')
    .delete()
    .eq('id', video.id);

  if (dbError) {
    throw new Error(`Failed to delete video: ${dbError.message}`);
  }

  // Best-effort storage cleanup across video, poster, watermarked share MP4, captions, and carousel slides
  try {
    const pathsToDelete = new Set<string>();
    for (const candidateUrl of [
      video.video_url,
      video.thumbnail_url,
      video.share_mp4_url,
      video.captions_url,
      ...(video.carousel_images ?? []).map((img) => img.url),
    ]) {
      const p = extractStoragePath(candidateUrl, 'videos');
      if (p) pathsToDelete.add(p);
    }

    if (pathsToDelete.size > 0 && supabase.storage) {
      await supabase.storage.from('videos').remove([...pathsToDelete]);
    }
  } catch (err) {
    console.warn('Storage cleanup non-critical warning:', err);
  }
}
