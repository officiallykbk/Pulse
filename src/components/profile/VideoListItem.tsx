import { memo } from 'react';
import { Eye, Film, Heart, MoreVertical } from 'lucide-react';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import type { Video } from '@/types';
import { uploadStatus } from '@/lib/uploadStatus';

function formatCount(n: number) {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

interface VideoListItemProps {
  video: Video;
  onPlay?: () => void;
  resumeAt?: number;
  showStatus?: boolean;
  highlighted?: boolean;
  onManage?: (video: Video) => void;
}

/** Compact video row used across Profile tabs (uploads, likes, saved, and watch history). */
export const VideoListItem = memo(function VideoListItem({
  video,
  onPlay,
  resumeAt,
  showStatus,
  highlighted,
  onManage,
}: VideoListItemProps) {
  const coverUrl = video.thumbnail_url || video.carousel_images?.[0]?.url || null;
  return (
    <div className={`flex items-center gap-3 rounded-lg bg-surface-elevated p-2 ${highlighted ? 'ring-1 ring-accent/50' : ''}`}>
      <div className="h-14 w-24 flex-shrink-0 overflow-hidden rounded-md bg-black">
        {coverUrl ? (
          <img src={resolveMediaUrl(coverUrl)} alt={video.title} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <Film className="h-5 w-5 text-white/20" />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <h4 className="truncate text-sm font-medium text-white">{video.title}</h4>
        {showStatus && <p className="mt-1 text-xs text-white/65">{uploadStatus(video)}</p>}
        {showStatus && video.status === 'rejected' && video.rejection_reason && <p className="mt-1 text-xs text-error">{video.rejection_reason}</p>}
        <div className="mt-1 flex items-center gap-3 text-[11px] text-white/40">
          <span className="flex items-center gap-1">
            <Eye className="h-3 w-3" />
            {formatCount(video.view_count)}
          </span>
          <span className="flex items-center gap-1">
            <Heart className="h-3 w-3" />
            {formatCount(video.like_count)}
          </span>
        </div>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {onPlay && (
          <button
            type="button"
            onClick={onPlay}
            className="rounded-full bg-accent/15 px-3 py-2 text-xs font-semibold text-accent transition-colors hover:bg-accent/25"
          >
            {resumeAt && resumeAt > 0
              ? `Resume ${Math.floor(resumeAt / 60)}:${String(Math.floor(resumeAt % 60)).padStart(2, '0')}`
              : 'Watch'}
          </button>
        )}
        {onManage && (
          <button
            type="button"
            onClick={() => onManage(video)}
            aria-label={`Manage ${video.title}`}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/60 transition-colors hover:bg-white/20 hover:text-white"
          >
            <MoreVertical className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
});

