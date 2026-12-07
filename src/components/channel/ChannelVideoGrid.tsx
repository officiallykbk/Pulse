import { memo } from 'react';
import { Eye, Film, Heart, Images, Loader2 } from 'lucide-react';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import type { Video } from '@/types';
import { formatCompactCount } from './channelUtils';

interface ChannelVideoGridProps {
  videos: Video[];
  loadingVideos: boolean;
  onPlayVideo: (video: Video) => void;
}

/** 9:16 aspect video grid for a creator's public uploaded videos. */
export const ChannelVideoGrid = memo(function ChannelVideoGrid({
  videos,
  loadingVideos,
  onPlayVideo,
}: ChannelVideoGridProps) {
  return (
    <>
      {/* Videos Section Header */}
      <div className="mt-7 border-b border-white/10 pb-2.5">
        <div className="inline-flex items-center gap-2 border-b-2 border-accent pb-2 text-xs font-semibold uppercase tracking-wider text-white">
          <Film className="h-3.5 w-3.5 text-accent" />
          <span>Videos ({videos.length})</span>
        </div>
      </div>

      {/* Videos Grid */}
      {loadingVideos && videos.length === 0 ? (
        <div className="flex items-center justify-center py-14">
          <Loader2 className="h-7 w-7 animate-spin text-white/50" />
        </div>
      ) : videos.length === 0 ? (
        <div className="py-14 text-center">
          <Film className="mx-auto mb-2 h-8 w-8 text-white/15" />
          <p className="text-sm text-white/45">No public videos published yet</p>
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-3 gap-1.5" role="list" aria-label="Channel videos">
          {videos.map((video) => (
            <button
              key={video.id}
              type="button"
              role="listitem"
              onClick={() => onPlayVideo(video)}
              aria-label={`Play ${video.title}`}
              className="group relative aspect-[9/16] overflow-hidden rounded-lg bg-surface-raised text-left"
            >
              {video.thumbnail_url ? (
                <img
                  src={resolveMediaUrl(video.thumbnail_url)}
                  alt={video.title}
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-surface-elevated">
                  <Film className="h-6 w-6 text-white/20" />
                </div>
              )}
              {video.media_type === 'carousel' && (
                <span
                  aria-label="Photo carousel"
                  className="pointer-events-none absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-md bg-black/55 text-white/90 backdrop-blur-sm"
                >
                  <Images className="h-3 w-3" />
                </span>
              )}
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
              <div className="absolute bottom-1.5 left-1.5 right-1.5">
                <p className="line-clamp-1 text-[11px] font-medium text-white/90">
                  {video.title}
                </p>
                <div className="mt-0.5 flex items-center gap-2 text-[10px] font-semibold text-white/75">
                  <span className="flex items-center gap-0.5">
                    <Eye className="h-3 w-3" />
                    {formatCompactCount(video.view_count)}
                  </span>
                  <span className="flex items-center gap-0.5">
                    <Heart className="h-2.5 w-2.5" />
                    {formatCompactCount(video.like_count)}
                  </span>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </>
  );
});

