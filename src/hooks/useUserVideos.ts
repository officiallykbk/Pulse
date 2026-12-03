import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/services/supabase';
import type { Video } from '@/types';

export function useUserVideos(userId: string | null) {
  const [uploaded, setUploaded] = useState<Video[]>([]);
  const [liked, setLiked] = useState<Video[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchUploaded = useCallback(async () => {
    if (!userId) {
      setUploaded([]);
      return;
    }
    try {
      const { data } = await supabase
        .from('videos')
        .select('*')
        .eq('uploader_id', userId)
        .order('created_at', { ascending: false });
      setUploaded(data ?? []);
    } catch {
      setUploaded([]);
    }
  }, [userId]);

  const fetchLiked = useCallback(async () => {
    if (!userId) {
      setLiked([]);
      return;
    }
    try {
      const { data: likeData } = await supabase
        .from('likes')
        .select('video_id')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });

      if (!likeData || likeData.length === 0) {
        setLiked([]);
        return;
      }

      const videoIds = likeData.map((l) => l.video_id);
      const { data: videoData } = await supabase
        .from('videos')
        .select('*')
        .in('id', videoIds)
        .eq('is_active', true);

      const ordered = (videoData ?? []).sort(
        (a, b) => videoIds.indexOf(a.id) - videoIds.indexOf(b.id)
      );
      setLiked(ordered);
    } catch {
      setLiked([]);
    }
  }, [userId]);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        await Promise.all([fetchUploaded(), fetchLiked()]);
      } finally {
        setLoading(false);
      }
    })();
  }, [fetchUploaded, fetchLiked]);

  const refresh = useCallback(() => Promise.all([fetchUploaded(), fetchLiked()]), [fetchUploaded, fetchLiked]);
  return { uploaded, liked, loading, refresh };
}
