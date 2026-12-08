import { useState, useCallback, useRef } from 'react';
import { supabase, publicSupabase } from '@/services/supabase';
import { sessionService } from '@/services/session';
import { getFeedSessionId, type FeedSignalType } from '@/services/feedRanker';
import type { Video } from '@/types';

const PAGE_SIZE = 10;

async function enrichSingleVideoWithProfile(video: Video): Promise<Video> {
  if (!video.uploader_id || video.uploader) return video;
  try {
    const { data: profile } = await publicSupabase
      .from('profiles')
      .select('id, display_name, avatar_url, tips_enabled, is_verified')
      .eq('id', video.uploader_id)
      .maybeSingle();
    if (profile) {
      return { ...video, uploader: profile };
    }
  } catch {
    // Non-blocking: retain video even if profile lookup fails
  }
  return video;
}

/**
 * Server-computed feed hook.
 *
 * All candidate selection, scoring, review-gate filtering, and re-ranking occur
 * inside PostgreSQL `public.get_feed` behind the `/api/feed` seam. No ranking or
 * fallback ordering runs in the browser.
 */
export type FeedMode = 'for_you' | 'following';

export function useVideos() {
  const [feedMode, setFeedModeState] = useState<FeedMode>('for_you');
  const [videos, setVideos] = useState<Video[]>([]);
  const [initialLoading, setInitialLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const loadingMoreRef = useRef(false);
  const videosRef = useRef<Video[]>([]);
  const feedModeRef = useRef<FeedMode>('for_you');

  videosRef.current = videos;
  feedModeRef.current = feedMode;

  const loadVideos = useCallback(async (reset: boolean = false, modeOverride?: FeedMode) => {
    const activeMode = modeOverride ?? feedModeRef.current;
    if (reset) {
      setInitialLoading(true);
      setHasMore(true);
    } else {
      if (loadingMoreRef.current) return;
      loadingMoreRef.current = true;
      setLoadingMore(true);
    }
    setError(null);

    try {
      const isSignedIn = Boolean(sessionService.getSnapshot().user);
      const sessionId = getFeedSessionId(isSignedIn);

      let rpcRes;
      if (activeMode === 'following') {
        const lastVideo = reset ? null : videosRef.current[videosRef.current.length - 1];
        rpcRes = await supabase.rpc('get_following_feed', {
          p_limit: PAGE_SIZE,
          p_cursor_created_at: lastVideo?.created_at ?? null,
          p_cursor_id: lastVideo?.id ?? null,
        });
      } else {
        const excludeIds = reset ? [] : videosRef.current.map((v) => v.id).slice(-100);
        rpcRes = await supabase.rpc('get_feed', {
          p_limit: PAGE_SIZE,
          p_session_id: sessionId,
          p_exclude_video_ids: excludeIds,
        });
      }

      if (rpcRes.error) {
        setError(rpcRes.error.message || 'Unable to load feed');
        return;
      }

      const rawRows = (Array.isArray(rpcRes.data) ? rpcRes.data : []) as Array<
        Video & {
          uploader_display_name?: string | null;
          uploader_avatar_url?: string | null;
          uploader_tips_enabled?: boolean | null;
          uploader_is_verified?: boolean | null;
        }
      >;

      if (rawRows.length === 0) {
        if (reset) setVideos([]);
        setHasMore(false);
        return;
      }

      const normalizedBatch: Video[] = rawRows.map((row) => {
        const {
          uploader_display_name,
          uploader_avatar_url,
          uploader_tips_enabled,
          uploader_is_verified,
          ...rest
        } = row;
        return {
          ...rest,
          uploader:
            row.uploader ??
            (row.uploader_id
              ? {
                  id: row.uploader_id,
                  display_name: uploader_display_name ?? null,
                  avatar_url: uploader_avatar_url ?? null,
                  ...(typeof uploader_tips_enabled === 'boolean'
                    ? { tips_enabled: uploader_tips_enabled }
                    : {}),
                  ...(typeof uploader_is_verified === 'boolean'
                    ? { is_verified: uploader_is_verified }
                    : {}),
                }
              : null),
        };
      });

      if (reset) {
        setVideos(normalizedBatch);
      } else {
        setVideos((prev) => {
          const existingIds = new Set(prev.map((v) => v.id));
          const uniqueNew = normalizedBatch.filter((v) => !existingIds.has(v.id));
          if (uniqueNew.length === 0) {
            setHasMore(false);
          }
          return [...prev, ...uniqueNew];
        });
      }

      if (normalizedBatch.length < PAGE_SIZE) {
        setHasMore(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load feed');
    } finally {
      setInitialLoading(false);
      setLoadingMore(false);
      loadingMoreRef.current = false;
    }
  }, []);

  /**
   * Server-side signal hook seam (Phase 2 connects swipe-away outcomes directly
   * to `/api/feed/outcome` without any React-side score calculation).
   */
  const recordFeedSignal: (
    video: Video,
    signal: FeedSignalType,
    activeVideoIndex?: number,
  ) => void = useCallback(() => {
    // Intentional server-only seam in Phase 1: zero client-side re-ranking.
  }, []);

  const loadVideoById = useCallback(async (videoId: string) => {
    if (!videoId || videosRef.current.some((video) => video.id === videoId)) return;
    try {
      const { data: queriedData, error: selectError } = await supabase
        .from('videos')
        .select(
          'id, title, description, video_url, thumbnail_url, duration_seconds, uploader_id, is_active, status, visibility, comments_enabled, pinned_comment_id, hls_master_url, share_mp4_url, captions_url, media_type, carousel_images, category, tags, audio_track_id, audio_title, view_count, like_count, comment_count, share_count, created_at',
        )
        .eq('id', videoId)
        .eq('is_active', true)
        .in('status', ['published', 'ready'])
        .eq('visibility', 'public')
        .maybeSingle();

      let initialData: Video | null = (queriedData as Video | null) ?? null;

      if (selectError && selectError.code === '42703') {
        const fallback = await supabase
          .from('videos')
          .select(
            'id, title, description, video_url, thumbnail_url, duration_seconds, uploader_id, is_active, status, visibility, hls_master_url, category, tags, view_count, like_count, comment_count, share_count, created_at',
          )
          .eq('id', videoId)
          .eq('is_active', true)
          .in('status', ['published', 'ready'])
          .eq('visibility', 'public')
          .maybeSingle();
        initialData = (fallback.data as Video | null) ?? null;
      }

      if (initialData) {
        const enriched = await enrichSingleVideoWithProfile(initialData as Video);
        setVideos((current) =>
          current.some((video) => video.id === enriched.id) ? current : [enriched, ...current],
        );
      }
    } catch {
      // Non-blocking if deep-linked video fetch fails or is blocked
    }
  }, []);

  const injectVideo = useCallback((video: Video) => {
    setVideos((current) => (current.some((v) => v.id === video.id) ? current : [video, ...current]));
  }, []);

  const removeVideo = useCallback((videoId: string) => {
    setVideos((current) => current.filter((v) => v.id !== videoId));
  }, []);

  const removeVideosByCreator = useCallback((creatorId: string) => {
    setVideos((current) => current.filter((v) => v.uploader_id !== creatorId));
  }, []);

  const setFeedMode = useCallback(
    (nextMode: FeedMode) => {
      if (nextMode === feedModeRef.current) return;
      feedModeRef.current = nextMode;
      setFeedModeState(nextMode);
      setVideos([]);
      void loadVideos(true, nextMode);
    },
    [loadVideos]
  );

  return {
    feedMode,
    setFeedMode,
    videos,
    initialLoading,
    loadingMore,
    hasMore,
    error,
    loadVideos,
    loadVideoById,
    injectVideo,
    removeVideo,
    removeVideosByCreator,
    recordFeedSignal,
  };
}
