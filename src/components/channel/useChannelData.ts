import { useEffect, useState } from 'react';
import { supabase, publicSupabase } from '@/services/supabase';
import type { CreatorPreview } from '@/components/CreatorChannelScreen';
import type { Video, Profile } from '@/types';

interface UseChannelDataOptions {
  creator: CreatorPreview;
  feedVideos?: Video[];
}

/** Fetches creator profile, follow counts, and public published videos. */
export function useChannelData({ creator, feedVideos = [] }: UseChannelDataOptions) {
  const [profile, setProfile] = useState<Partial<Profile> | null>(() => ({
    id: creator.id,
    display_name: creator.display_name ?? null,
    avatar_url: creator.avatar_url ?? null,
    bio: null,
  }));
  const [videos, setVideos] = useState<Video[]>(() =>
    feedVideos.filter((v) => v.uploader_id === creator.id)
  );
  const [loadingVideos, setLoadingVideos] = useState(true);
  const [followerCount, setFollowerCount] = useState(0);
  const [followingCount, setFollowingCount] = useState(0);

  useEffect(() => {
    let active = true;

    setProfile({
      id: creator.id,
      display_name: creator.display_name ?? null,
      avatar_url: creator.avatar_url ?? null,
      bio: null,
    });

    const initialMatches = feedVideos.filter((v) => v.uploader_id === creator.id);
    setVideos(initialMatches);
    setLoadingVideos(true);

    async function loadChannelData() {
      let resolvedCreator = creator;
      // 1. Load public profile details
      try {
        const { data: profileData } = await publicSupabase
          .from('profiles')
          .select('id, display_name, bio, external_url, tips_enabled, is_verified, avatar_url, tier')
          .eq('id', creator.id)
          .maybeSingle();

        if (active && profileData) {
          resolvedCreator = { ...creator, ...profileData };
          setProfile((prev) => ({
            ...prev,
            ...profileData,
            display_name: profileData.display_name ?? prev?.display_name ?? null,
            avatar_url: profileData.avatar_url ?? prev?.avatar_url ?? null,
          }));
        } else if (active && typeof supabase.from === 'function') {
          const { data: authedProfile } = await supabase
            .from('profiles')
            .select('id, display_name, bio, external_url, tips_enabled, is_verified, avatar_url, tier')
            .eq('id', creator.id)
            .maybeSingle();
          if (active && authedProfile) {
            resolvedCreator = { ...creator, ...authedProfile };
            setProfile((prev) => ({
              ...prev,
              ...authedProfile,
              display_name: authedProfile.display_name ?? prev?.display_name ?? null,
              avatar_url: authedProfile.avatar_url ?? prev?.avatar_url ?? null,
            }));
          }
        }
      } catch {
        // Fallback to initial creator preview
      }

      // 2. Load follower & following counts
      try {
        const [followersRes, followingRes] = await Promise.all([
          supabase
            .from('follows')
            .select('id', { count: 'exact', head: true })
            .eq('following_id', creator.id),
          supabase
            .from('follows')
            .select('id', { count: 'exact', head: true })
            .eq('follower_id', creator.id),
        ]);
        if (active) {
          setFollowerCount(followersRes.count ?? 0);
          setFollowingCount(followingRes.count ?? 0);
        }
      } catch {
        // Non-blocking
      }

      // 3. Load creator's public published videos
      try {
        const { data: fetchedVideos, error: queryError } = await supabase
          .from('videos')
          .select(
            'id, title, description, video_url, thumbnail_url, duration_seconds, uploader_id, is_active, status, visibility, comments_enabled, pinned_comment_id, hls_master_url, share_mp4_url, captions_url, media_type, carousel_images, audio_track_id, audio_title, view_count, like_count, comment_count, share_count, created_at'
          )
          .eq('uploader_id', creator.id)
          .eq('is_active', true)
          .in('status', ['published', 'ready'])
          .in('visibility', ['public', 'age_restricted'])
          .order('created_at', { ascending: false });

        let videoRows: Video[] | null = (fetchedVideos as Video[] | null) ?? null;

        if (
          queryError &&
          (queryError.code === '42703' ||
            queryError.message?.toLowerCase().includes('status') ||
            queryError.message?.toLowerCase().includes('visibility') ||
            queryError.message?.toLowerCase().includes('media_type'))
        ) {
          const fallback = await supabase
            .from('videos')
            .select(
              'id, title, description, video_url, thumbnail_url, duration_seconds, uploader_id, is_active, view_count, like_count, comment_count, share_count, created_at'
            )
            .eq('uploader_id', creator.id)
            .eq('is_active', true)
            .order('created_at', { ascending: false });
          videoRows = ((fallback.data ?? []) as Video[]).map((v) => ({
            ...v,
            status: 'published' as const,
            visibility: 'public' as const,
          }));
        }

        if (active && videoRows && videoRows.length > 0) {
          const resolvedTipsEnabled = (resolvedCreator as Partial<Profile>).tips_enabled;
          const resolvedIsVerified = (resolvedCreator as Partial<Profile>).is_verified;
          setVideos(
            videoRows.map((v) => ({
              ...v,
              uploader: {
                id: creator.id,
                display_name: resolvedCreator.display_name ?? null,
                avatar_url: resolvedCreator.avatar_url ?? null,
                ...(typeof resolvedTipsEnabled === 'boolean' ? { tips_enabled: resolvedTipsEnabled } : {}),
                ...(typeof resolvedIsVerified === 'boolean' ? { is_verified: resolvedIsVerified } : {}),
              },
            }))
          );
        }
      } catch {
        // Keep initialMatches from feedVideos if query fails
      } finally {
        if (active) setLoadingVideos(false);
      }
    }

    void loadChannelData();

    return () => {
      active = false;
    };
  }, [creator, feedVideos]);

  return {
    profile,
    videos,
    loadingVideos,
    followerCount,
    setFollowerCount,
    followingCount,
  };
}
