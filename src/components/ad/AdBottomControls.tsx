import { ExternalLink, Lock, SkipForward } from 'lucide-react';

interface AdBottomControlsProps {
  clickThroughUrl?: string | null;
  canSkip: boolean;
  timeLeft: number;
  progress: number;
  onClickThrough: (e: React.MouseEvent) => void;
  onSkip: () => void;
}

/** Controls at the bottom of the ad: safe external CTA, skip countdown bar, or Skip button. */
export function AdBottomControls({
  clickThroughUrl,
  canSkip,
  timeLeft,
  progress,
  onClickThrough,
  onSkip,
}: AdBottomControlsProps) {
  return (
    <div
      className="relative z-10 w-full px-5 space-y-3"
      style={{
        paddingBottom: 'max(5.25rem, calc(4.5rem + env(safe-area-inset-bottom, 0px)))',
      }}
    >
      {/* Learn More CTA */}
      {clickThroughUrl && (
        <button
          onClick={onClickThrough}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-white/10 font-medium text-white backdrop-blur-md ring-1 ring-white/20 transition-all active:scale-[0.98] hover:bg-white/15"
        >
          <span>Learn More</span>
          <ExternalLink className="h-4 w-4 text-white/70" />
        </button>
      )}

      {/* 5-Second Skip Countdown or Immediate Skip Button */}
      {!canSkip ? (
        <div className="flex flex-col items-center gap-2 rounded-xl bg-black/60 p-3 ring-1 ring-white/10 backdrop-blur-md">
          <div className="flex w-full items-center justify-between text-xs text-white/60">
            <span className="flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 text-white/40" />
              <span>Locked during ad</span>
            </span>
            <span className="font-semibold text-white/90">
              Skip in {timeLeft}s
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
            <div
              className="h-full rounded-full bg-accent transition-all duration-1000 ease-linear"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      ) : (
        <button
          onClick={onSkip}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-accent font-semibold text-white shadow-lg transition-transform active:scale-[0.98] hover:bg-accent-hover"
        >
          <SkipForward className="h-5 w-5" />
          <span>Skip Ad</span>
        </button>
      )}
    </div>
  );
}
