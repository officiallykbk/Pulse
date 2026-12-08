import { useState, useCallback, useEffect } from 'react';
import { supabase, publicSupabase } from '@/services/supabase';
import { getBlockedUserIds } from '@/services/userBlocksService';
import type { Video } from '@/types';

interface SearchMatch {
  id: string;
  relevance: number;
}

export interface CreatorSearchResult {
  id: string;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  tips_enabled?: boolean;
  is_verified?: boolean;
  follower_count?: number;
  video_count?: number;
}

export interface TrendingTag {
  tag: string;
  video_count: number;
}

const TRENDING_CACHE_TTL_MS = 5 * 60 * 1000;
let trendingCache: { fetchedAt: number; tags: TrendingTag[]; videos: Video[] } | null = null;

export function useVideoSearch() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Video[]>([]);
  const [creatorResults, setCreatorResults] = useState<CreatorSearchResult[]>([]);
  const [trendingTags, setTrendingTags] = useState<TrendingTag[]>(() =>
    trendingCache && Date.now() - trendingCache.fetchedAt < TRENDING_CACHE_TTL_MS ? trendingCache.tags : []
  );
  const [trendingVideos, setTrendingVideos] = useState<Video[]>(() =>
    trendingCache && Date.now() - trendingCache.fetchedAt < TRENDING_CACHE_TTL_MS ? trendingCache.videos : []
  );
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [searchError, setSearchError] = useState(false);

  useEffect(() => {
    if (trendingCache && Date.now() - trendingCache.fetchedAt < TRENDING_CACHE_TTL_MS) return;
    let active = true;

    async function loadTrending() {
      try {
        const nowIso = new Date().toISOString();
        const videosBase = typeof publicSupabase?.from === 'function'
          ? publicSupabase
              .from('videos')
              .select('id, title, description, video_url, thumbnail_url, duration_seconds, uploader_id, is_active, status, visibility, comments_enabled, pinned_comment_id, hls_master_url, share_mp4_url, captions_url, media_type, carousel_images, publish_at, audio_track_id, audio_title, tags, view_count, like_count, comment_count, share_count, created_at')
              .eq('is_active', true)
              .in('status', ['published', 'ready'])
              .eq('visibility', 'public')
          : null;
        const videosFiltered = videosBase && typeof (videosBase as { or?: (f: string) => typeof videosBase }).or === 'function'
          ? (videosBase as { or: (f: string) => typeof videosBase }).or(`publish_at.is.null,publish_at.lte.${nowIso}`)
          : videosBase;

        const [tagsRes, videosRes, blockedIds] = await Promise.all([
          typeof publicSupabase?.rpc === 'function'
            ? publicSupabase.rpc('get_trending_tags', { result_limit: 10 })
            : Promise.resolve({ data: null, error: null }),
          videosFiltered
            ? videosFiltered.order('trending_score', { ascending: false }).limit(9)
            : Promise.resolve({ data: null, error: null }),
          getBlockedUserIds(),
        ]);

        if (!active) return;
        const tags = Array.isArray(tagsRes?.data)
          ? (tagsRes.data as Array<{ tag: string; video_count: number | string }>).map((t) => ({
              tag: t.tag,
              video_count: Number(t.video_count ?? 0),
            }))
          : [];
        const nowMs = Date.now();
        const rawVideos = (Array.isArray(videosRes?.data) ? (videosRes.data as Video[]) : []).filter(
          (v) =>
            (!v.publish_at || Date.parse(v.publish_at) <= nowMs) &&
            (!v.uploader_id || !blockedIds.has(v.uploader_id))
        );

        const uploaderIds = [...new Set(rawVideos.map((v) => v.uploader_id).filter(Boolean))] as string[];
        const profileMap = new Map<string, { id: string; display_name: string | null; avatar_url: string | null; tips_enabled?: boolean; is_verified?: boolean }>();
        if (uploaderIds.length > 0 && typeof publicSupabase?.from === 'function') {
          try {
            const { data: profiles } = await publicSupabase
              .from('profiles')
              .select('id, display_name, avatar_url, tips_enabled, is_verified')
              .in('id', uploaderIds);
            (profiles ?? []).forEach((p) => {
              if (p && typeof p.id === 'string') {
                profileMap.set(p.id, p);
              }
            });
          } catch {
            // Non-blocking profile enrichment
          }
        }
        if (!active) return;
        const videos = rawVideos.map((v) => {
          if (v.uploader || !v.uploader_id) return v;
          const found = profileMap.get(v.uploader_id);
          return found ? { ...v, uploader: found } : v;
        });

        trendingCache = { fetchedAt: Date.now(), tags, videos };
        setTrendingTags(tags);
        setTrendingVideos(videos);
      } catch {
        // Non-blocking: search remains usable without trending preview
      }
    }

    void loadTrending();
    return () => {
      active = false;
    };
  }, []);

  const clearSearch = useCallback(() => {
    setQuery('');
    setResults([]);
    setCreatorResults([]);
    setSearched(false);
    setSearchError(false);
  }, []);

  const performSearch = useCallback(async (q: string, signal: AbortSignal) => {
    const trimmed = q.trim().replace(/[%_(),]/g, ' ').trim();
      if (!trimmed) {
      setResults([]);
      setCreatorResults([]);
      setSearched(false);
      setLoading(false);
      return;
    }
    setLoading(true);
    setSearched(true);
    setSearchError(false);

    try {
      const creatorSearchPromise = (async (): Promise<CreatorSearchResult[]> => {
        try {
          const { data: rpcCreators, error: creatorRpcErr } = await supabase
            .rpc('search_public_creators', { search_query: trimmed, result_limit: 20 })
            .abortSignal(signal);
          if (!creatorRpcErr && Array.isArray(rpcCreators)) {
            return (rpcCreators as CreatorSearchResult[]).map((c) => ({
              ...c,
              follower_count: Number(c.follower_count ?? 0),
              video_count: Number(c.video_count ?? 0),
            }));
          }
          const { data: fallbackCreators } = await publicSupabase
            .from('profiles')
            .select('id, display_name, avatar_url, bio, tips_enabled')
            .ilike('display_name', `%${trimmed}%`)
            .limit(20)
            .abortSignal(signal);
          return (fallbackCreators ?? []) as CreatorSearchResult[];
        } catch {
          return [];
        }
      })();

      let matches: SearchMatch[] = [];
      const { data: rawMatches, error: rpcError } = await supabase
        .rpc('search_public_videos', { search_query: trimmed, result_limit: 30 })
        .abortSignal(signal);

      if (rpcError || !rawMatches) {
        // Fallback for unmigrated database without search_public_videos RPC
        const { data: textMatches } = await publicSupabase
          .from('videos')
          .select('id')
          .eq('is_active', true)
          .or(`title.ilike.%${trimmed}%,description.ilike.%${trimmed}%`)
          .limit(30)
          .abortSignal(signal);
        matches = (textMatches ?? []).map((m, idx) => ({ id: m.id, relevance: 30 - idx }));
      } else {
        matches = rawMatches as SearchMatch[];
      }

      if (signal.aborted) return;
      const foundCreators = await creatorSearchPromise;
      if (signal.aborted) return;
      setCreatorResults(foundCreators);

      if (!matches.length) {
        setResults([]);
        return;
      }

      const { data: initialData, error: selectError } = await supabase
        .from('videos')
        .select('id, title, description, video_url, thumbnail_url, duration_seconds, uploader_id, is_active, status, visibility, comments_enabled, pinned_comment_id, hls_master_url, share_mp4_url, captions_url, media_type, carousel_images, publish_at, audio_track_id, audio_title, view_count, like_count, comment_count, share_count, created_at')
        .in('id', matches.map((match) => match.id))
        .eq('is_active', true)
        .in('status', ['published', 'ready'])
        .eq('visibility', 'public')
        .abortSignal(signal);

      let data: Video[] | null = (initialData as Video[] | null) ?? null;

      if (selectError && (selectError.code === '42703' || selectError.message?.toLowerCase().includes('status') || selectError.message?.toLowerCase().includes('visibility') || selectError.message?.toLowerCase().includes('media_type'))) {
        const fallback = await supabase
          .from('videos')
          .select('id, title, description, video_url, thumbnail_url, duration_seconds, uploader_id, is_active, view_count, like_count, comment_count, share_count, created_at')
          .in('id', matches.map((match) => match.id))
          .eq('is_active', true)
          .abortSignal(signal);
        data = ((fallback.data ?? []) as Video[]).map((v) => ({
          ...v,
          status: 'published' as const,
          visibility: 'public' as const,
        }));
      }

      if (signal.aborted) return;
      const blockedIds = await getBlockedUserIds();
      if (signal.aborted) return;
      const nowMs = Date.now();
      const rows = ((data ?? []) as Video[]).filter(
        (v) =>
          (!v.publish_at || Date.parse(v.publish_at) <= nowMs) &&
          (!v.uploader_id || !blockedIds.has(v.uploader_id))
      );
      const uploaderIds = [...new Set(rows.map((v) => v.uploader_id).filter(Boolean))] as string[];
      const profileMap = new Map<string, { id: string; display_name: string | null; avatar_url: string | null; tips_enabled?: boolean; is_verified?: boolean }>();
      if (uploaderIds.length > 0) {
        try {
          const { data: profiles } = await supabase
            .from('profiles')
            .select('id, display_name, avatar_url, tips_enabled, is_verified')
            .in('id', uploaderIds)
            .abortSignal(signal);
          (profiles ?? []).forEach((p) => {
            if (p && typeof p.id === 'string' && 'display_name' in p) {
              profileMap.set(p.id, p);
            }
          });
        } catch {
          // Non-blocking: search results remain usable even if profile batch lookup fails
        }
      }
      if (signal.aborted) return;
      const enrichedRows = rows.map((v) => {
        if (v.uploader || !v.uploader_id) return v;
        const found = profileMap.get(v.uploader_id);
        return found ? { ...v, uploader: found } : v;
      });
      const videosById = new Map(enrichedRows.map((video) => [video.id, video]));
      setResults(matches.map((match) => videosById.get(match.id)).filter((video): video is NonNullable<typeof video> => Boolean(video)));
    } catch {
      if (!signal.aborted) {
        setResults([]);
        setSearchError(true);
      }
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      if (query.trim()) {
        performSearch(query, controller.signal);
      } else {
        setResults([]);
        setCreatorResults([]);
        setSearched(false);
        setSearchError(false);
        setLoading(false);
      }
    }, 300);
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [query, performSearch]);

  return {
    query,
    setQuery,
    results,
    creatorResults,
    trendingTags,
    trendingVideos,
    loading,
    searched,
    searchError,
    clearSearch,
  };
}
