import { memo } from 'react';

interface AgeGateOverlayProps {
  onConfirmAge: () => void;
}

/** Full-card 18+ age-restriction gate overlay shown before verification. */
export const AgeGateOverlay = memo(function AgeGateOverlay({ onConfirmAge }: AgeGateOverlayProps) {
  return (
    <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/85 p-6 text-center">
      <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full border border-red-500/20 bg-red-500/10 text-red-500">
        <span className="text-xl font-bold">18+</span>
      </div>
      <h3 className="mb-2 text-lg font-bold text-white">Age-Restricted Content</h3>
      <p className="mb-6 max-w-xs text-xs text-neutral-400">
        This video is marked as 18+ Only. Confirm your age with our privacy-first declaration to watch.
      </p>
      <button
        onClick={onConfirmAge}
        className="rounded-full bg-[#E50914] px-6 py-2.5 text-sm font-semibold text-white shadow-lg transition-colors hover:bg-[#B80710] active:scale-95"
      >
        Confirm Age (18+)
      </button>
    </div>
  );
});

