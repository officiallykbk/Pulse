import { memo } from 'react';

interface VideoCaptionProps {
  creatorName: string;
  title: string;
  description?: string | null;
  expanded: boolean;
  onToggleExpand: () => void;
  onOpenChannel: () => void;
}

/** Bottom-left creator handle and expandable video caption overlay. */
export const VideoCaption = memo(function VideoCaption({
  creatorName,
  title,
  description,
  expanded,
  onToggleExpand,
  onOpenChannel,
}: VideoCaptionProps) {
  const captionText = [title, description].filter(Boolean).join(' ');
  const canExpand = captionText.length > 88;

  return (
    <div
      className={`video-caption absolute left-0 right-0 z-20 px-4 pb-1 pr-18 sm:pr-20 ${expanded ? 'is-expanded' : ''}`}
    >
      <button
        type="button"
        onClick={onOpenChannel}
        aria-label={`View @${creatorName}'s channel`}
        className="mb-1.5 inline-flex items-center text-left text-sm font-bold text-white transition-opacity hover:opacity-85 active:opacity-70 [text-shadow:0_1px_3px_rgba(0,0,0,0.95)]"
      >
        @{creatorName}
      </button>
      <h2 className={`video-caption-copy text-[15px] leading-snug text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.95)] sm:text-base ${expanded ? '' : 'line-clamp-2'}`}>
        <span className="font-semibold">{title}</span>
        {description && <span className="font-normal text-white/85"> {description}</span>}
      </h2>
      {canExpand && (
        <button
          type="button"
          onClick={onToggleExpand}
          aria-expanded={expanded}
          className="mt-1 min-h-8 rounded-full pr-3 text-xs font-semibold text-white/75 [text-shadow:0_1px_3px_rgba(0,0,0,0.95)]"
        >
          {expanded ? 'Show less' : 'More'}
        </button>
      )}
    </div>
  );
});
