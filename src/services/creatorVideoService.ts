import { supabase } from '@/services/supabase';
import type { VideoVisibility } from '@/types';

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
 * Permanently deletes a creator's video and removes its stored media assets.
 */
export async function deleteVideoAsCreator(
  video: { id: string; video_url?: string | null; thumbnail_url?: string | null }
): Promise<void> {
  const { error: dbError } = await supabase
    .from('videos')
    .delete()
    .eq('id', video.id);

  if (dbError) {
    throw new Error(`Failed to delete video: ${dbError.message}`);
  }

  // Best-effort storage cleanup
  try {
    const pathsToDelete: string[] = [];
    const videoPath = extractStoragePath(video.video_url, 'videos');
    if (videoPath) pathsToDelete.push(videoPath);
    const posterPath = extractStoragePath(video.thumbnail_url, 'videos');
    if (posterPath) pathsToDelete.push(posterPath);

    if (pathsToDelete.length > 0 && supabase.storage) {
      await supabase.storage.from('videos').remove(pathsToDelete);
    }
  } catch (err) {
    console.warn('Storage cleanup non-critical warning:', err);
  }
}
