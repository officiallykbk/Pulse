import { memo } from 'react';
import { Eye, Heart } from 'lucide-react';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import type { Video } from '@/types';
import { formatSearchCount } from './searchUtils';

interface SearchResultItemProps {
  video: Video;
  onClick: (video: Video) => void;
}

export const SearchResultItem = memo(function SearchResultItem({ video, onClick }: SearchResultItemProps) {
  return (
    <button
      onClick={() => onClick(video)}
      className="flex w-full items-center gap-3 rounded-lg bg-surface-raised p-2 text-left transition-colors active:bg-surface-elevated"
    >
      <div className="h-16 w-28 flex-shrink-0 overflow-hidden rounded-md bg-surface-elevated">
        {video.thumbnail_url ? (
          <img
            src={resolveMediaUrl(video.thumbnail_url)}
            alt={video.title}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <Eye className="h-5 w-5 text-white/20" />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-sm font-semibold text-white">{video.title}</h3>
        {video.description && (
          <p className="truncate text-xs text-white/50">{video.description}</p>
        )}
        <div className="mt-1 flex items-center gap-3 text-[11px] text-white/40">
          <span className="flex items-center gap-1">
            <Eye className="h-3 w-3" />
            {formatSearchCount(video.view_count)}
          </span>
          <span className="flex items-center gap-1">
            <Heart className="h-3 w-3" />
            {formatSearchCount(video.like_count)}
          </span>
        </div>
      </div>
    </button>
  );
});

