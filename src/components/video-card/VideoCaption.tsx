import { Fragment, memo } from 'react';
import { Music2 } from 'lucide-react';
import { VerifiedBadge } from '@/components/VerifiedBadge';

interface VideoCaptionProps {
  creatorName: string;
  isVerified?: boolean;
  title: string;
  description?: string | null;
  audioTrackId?: string | null;
  audioTitle?: string | null;
  expanded: boolean;
  onToggleExpand: () => void;
  onOpenChannel: () => void;
  onOpenSound?: (audioTrackId: string, audioTitle: string) => void;
  onOpenTag?: (tag: string) => void;
}

const HASHTAG_TOKEN_RE = /(#[\p{L}\p{N}_]+)/gu;

function renderCaptionWithHashtags(text: string, onOpenTag?: (tag: string) => void) {
  if (!onOpenTag || !text.includes('#')) return text;
  const parts = text.split(HASHTAG_TOKEN_RE);
  return parts.map((part, idx) => {
    if (part.startsWith('#') && part.length > 1) {
      const normalized = part.slice(1).toLowerCase();
      return (
        <button
          key={`${normalized}-${idx}`}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenTag(normalized);
          }}
          className="inline font-semibold text-white hover:underline"
        >
          {part}
        </button>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

/** Bottom-left creator handle, expandable caption, clickable hashtags, and tappable original sound overlay. */
export const VideoCaption = memo(function VideoCaption({
  creatorName,
  isVerified,
  title,
  description,
  audioTrackId,
  audioTitle,
  expanded,
  onToggleExpand,
  onOpenChannel,
  onOpenSound,
  onOpenTag,
}: VideoCaptionProps) {
  const captionText = [title, description].filter(Boolean).join(' ');
  const canExpand = captionText.length > 88;
  const soundLabel = audioTitle?.trim() || `Original sound · @${creatorName}`;

  return (
    <div
      className={`video-caption absolute left-0 right-0 z-20 px-4 pb-1 pr-18 sm:pr-20 ${expanded ? 'is-expanded' : ''}`}
    >
      <button
        type="button"
        onClick={onOpenChannel}
        aria-label={`View @${creatorName}'s channel`}
        className="mb-1.5 inline-flex items-center gap-1 text-left text-sm font-bold text-white transition-opacity hover:opacity-85 active:opacity-70 [text-shadow:0_1px_3px_rgba(0,0,0,0.95)]"
      >
        <span>@{creatorName}</span>
        {isVerified && <VerifiedBadge />}
      </button>
      <h2 className={`video-caption-copy text-[15px] leading-snug text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.95)] sm:text-base ${expanded ? '' : 'line-clamp-2'}`}>
        <span className="font-semibold">{renderCaptionWithHashtags(title, onOpenTag)}</span>
        {description && (
          <span className="font-normal text-white/85"> {renderCaptionWithHashtags(description, onOpenTag)}</span>
        )}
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
      {audioTrackId && onOpenSound && (
        <button
          type="button"
          onClick={() => onOpenSound(audioTrackId, soundLabel)}
          className="mt-1.5 inline-flex max-w-[240px] items-center gap-1.5 rounded-full bg-black/35 px-2.5 py-1 text-[11px] font-medium text-white/85 backdrop-blur-sm transition hover:bg-black/55"
        >
          <Music2 className="h-3 w-3 shrink-0 text-accent" />
          <span className="truncate">{soundLabel}</span>
        </button>
      )}
    </div>
  );
});
