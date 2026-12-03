import { ArrowLeft, Flag, Share2 } from 'lucide-react';

interface ChannelHeaderProps {
  displayName: string;
  onBack: () => void;
  onShare: () => void;
  onReport?: () => void;
}

/** Sticky top navigation bar for the creator channel view. */
export function ChannelHeader({ displayName, onBack, onShare, onReport }: ChannelHeaderProps) {
  return (
    <header className="sticky top-0 z-30 flex items-center justify-between border-b border-white/[0.06] bg-black/85 px-4 py-3 backdrop-blur-md">
      <button
        type="button"
        onClick={onBack}
        aria-label="Go back"
        className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.06] text-white transition hover:bg-white/10 active:scale-95"
      >
        <ArrowLeft className="h-5 w-5" />
      </button>

      <h1 className="max-w-[60%] truncate text-base font-bold text-white">
        @{displayName}
      </h1>

      <div className="flex items-center gap-1">
        {onReport && (
          <button
            type="button"
            onClick={onReport}
            aria-label={`Report @${displayName}`}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.06] text-white/70 transition hover:bg-white/10 hover:text-white active:scale-95"
          >
            <Flag className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          onClick={onShare}
          aria-label="Share channel"
          className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.06] text-white transition hover:bg-white/10 active:scale-95"
        >
          <Share2 className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
