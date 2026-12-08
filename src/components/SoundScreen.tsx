import { useEffect, useState } from 'react';
import { ArrowLeft, Film, Loader2, Music2, Upload } from 'lucide-react';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import { publicSupabase } from '@/services/supabase';
import { getBlockedUserIds } from '@/services/userBlocksService';
import type { Video } from '@/types';

interface SoundScreenProps {
  audioTrackId: string;
  audioTitle?: string | null;
  onBack: () => void;
  onPlayVideo: (video: Video, playlist: Video[]) => void;
  onUseSound: (sound: { audioTrackId: string; audioTitle: string }) => void;
}

/** Sound attribution page listing all public reels using the selected audio_track_id. */
export function SoundScreen({
  audioTrackId,
  audioTitle,
  onBack,
  onPlayVideo,
  onUseSound,
}: SoundScreenProps) {
  const [videos, setVideos] = useState<Video[]>([]);
  const [loading, setLoading] = useState(true);

  const label = audioTitle?.trim() || 'Original sound';

  useEffect(() => {
    let active = true;
    setLoading(true);

    async function loadSoundVideos() {
      try {
        const nowIso = new Date().toISOString();
        const baseQuery = publicSupabase
          .from('videos')
          .select(
            'id, title, description, video_url, thumbnail_url, duration_seconds, uploader_id, is_active, status, visibility, comments_enabled, pinned_comment_id, hls_master_url, share_mp4_url, captions_url, media_type, carousel_images, publish_at, audio_track_id, audio_title, view_count, like_count, comment_count, share_count, created_at'
          )
          .eq('audio_track_id', audioTrackId)
          .eq('is_active', true)
          .in('status', ['published', 'ready'])
          .eq('visibility', 'public');

        const scheduledFiltered =
          typeof (baseQuery as { or?: (f: string) => typeof baseQuery }).or === 'function'
            ? (baseQuery as { or: (f: string) => typeof baseQuery }).or(`publish_at.is.null,publish_at.lte.${nowIso}`)
            : baseQuery;

        const [{ data }, blockedIds] = await Promise.all([
          scheduledFiltered.order('created_at', { ascending: false }).limit(30),
          getBlockedUserIds(),
        ]);

        if (!active) return;
        const nowMs = Date.now();
        const rows = ((data ?? []) as Video[]).filter(
          (v) =>
            (!v.publish_at || Date.parse(v.publish_at) <= nowMs) &&
            (!v.uploader_id || !blockedIds.has(v.uploader_id))
        );
        const uploaderIds = [...new Set(rows.map((v) => v.uploader_id).filter(Boolean))] as string[];
        const profileMap = new Map<string, { id: string; display_name: string | null; avatar_url: string | null; tips_enabled?: boolean; is_verified?: boolean }>();
        if (uploaderIds.length > 0 && typeof publicSupabase?.from === 'function') {
          try {
            const { data: profiles } = await publicSupabase
              .from('profiles')
              .select('id, display_name, avatar_url, tips_enabled, is_verified')
              .in('id', uploaderIds);
            (profiles ?? []).forEach((p) => profileMap.set(p.id, p));
          } catch {
            // Retain sound videos even if optional profile enrichment fails
          }
        }
        if (!active) return;
        setVideos(
          rows.map((v) => {
            if (v.uploader || !v.uploader_id) return v;
            const found = profileMap.get(v.uploader_id);
            return found ? { ...v, uploader: found } : v;
          })
        );
      } catch {
        // Non-blocking
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadSoundVideos();

    return () => {
      active = false;
    };
  }, [audioTrackId]);

  return (
    <div
      className="h-full overflow-y-auto overscroll-y-contain bg-black px-4 pb-24 text-white"
      style={{ paddingTop: 'max(1.5rem, env(safe-area-inset-top))' }}
    >
      <div className="mx-auto max-w-md">
        <div className="mb-5 flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="Go back"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-raised transition-colors active:bg-surface-elevated"
          >
            <ArrowLeft className="h-5 w-5 text-white" />
          </button>
          <h1 className="text-lg font-bold text-white">Sound</h1>
        </div>

        <div className="mb-5 flex items-center gap-4 rounded-2xl bg-surface-raised p-4">
          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-accent/15 text-accent ring-1 ring-accent/25">
            <Music2 className="h-8 w-8" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-base font-bold text-white">{label}</h2>
            <p className="mt-1 text-xs text-white/50">
              {videos.length} {videos.length === 1 ? 'reel' : 'reels'}
            </p>
            <button
              type="button"
              onClick={() => onUseSound({ audioTrackId, audioTitle: label })}
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-accent px-4 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover"
            >
              <Upload className="h-3.5 w-3.5" />
              Use this sound
            </button>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-7 w-7 animate-spin text-accent" />
          </div>
        ) : videos.length === 0 ? (
          <div className="rounded-xl bg-surface-raised p-8 text-center text-xs text-white/45">
            No public reels with this sound yet.
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-1.5">
            {videos.map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => onPlayVideo(v, videos)}
                className="group relative aspect-[9/16] overflow-hidden rounded-lg bg-surface-raised"
              >
                {v.thumbnail_url ? (
                  <img
                    src={resolveMediaUrl(v.thumbnail_url)}
                    alt={v.title}
                    className="h-full w-full object-cover transition-transform group-hover:scale-105"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center">
                    <Film className="h-6 w-6 text-white/20" />
                  </div>
                )}
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-1.5 text-left">
                  <p className="truncate text-[10px] font-medium text-white">{v.title}</p>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
