import { Crown, Volume2, VolumeX } from 'lucide-react';
import type { UserTier } from '@/types';

interface AdTopBannerProps {
  title: string;
  tier: UserTier;
  hasVideo: boolean;
  muted: boolean;
  onUpgrade: () => void;
  onToggleMute: () => void;
}

/** Top bar showing sponsored badge, title, upgrade button, and mute toggle. */
export function AdTopBanner({
  title,
  tier,
  hasVideo,
  muted,
  onUpgrade,
  onToggleMute,
}: AdTopBannerProps) {
  return (
    <div
      className="relative z-10 flex items-center justify-between px-3.5"
      style={{
        paddingTop: 'max(3.875rem, calc(3.25rem + env(safe-area-inset-top, 0px)))',
      }}
    >
      <div className="flex min-w-0 items-center gap-2 rounded-full border border-white/15 bg-black/50 px-3 py-1.5 shadow-lg backdrop-blur-md">
        <span className="text-[10px] font-bold tracking-wider uppercase text-white/60">
          Sponsored
        </span>
        <span className="text-xs text-white/40">•</span>
        <span className="truncate text-xs font-medium text-white/85">
          {title}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <button
          onClick={onUpgrade}
          className="flex h-10 items-center gap-1.5 rounded-full border border-accent/40 bg-black/50 px-3.5 text-xs font-semibold text-white shadow-lg backdrop-blur-md transition-all hover:border-accent hover:bg-accent/15 active:scale-95"
        >
          <Crown className="h-3.5 w-3.5 text-accent" />
          <span>{tier === 'anonymous' ? 'Sign in' : 'Go Pro'}</span>
        </button>

        {hasVideo && (
          <button
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute' : 'Mute'}
            className={`flex h-10 w-10 items-center justify-center rounded-full border shadow-lg backdrop-blur-md transition-all active:scale-90 ${
              muted
                ? 'border-white/15 bg-black/45 text-white hover:bg-black/65'
                : 'border-white bg-white text-black'
            }`}
          >
            {muted ? <VolumeX className="h-[18px] w-[18px]" /> : <Volume2 className="h-[18px] w-[18px]" />}
          </button>
        )}
      </div>
    </div>
  );
}
