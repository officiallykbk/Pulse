import { ChevronLeft, Flag } from 'lucide-react';
import { REPORT_REASONS } from './optionsUtils';

interface ReportReasonListProps {
  onBack: () => void;
  onSelectReason: (reason: string) => void;
}

export function ReportReasonList({ onBack, onSelectReason }: ReportReasonListProps) {
  return (
    <div className="space-y-1">
      <button
        onClick={onBack}
        className="mb-2 flex items-center gap-2 text-sm text-white/60 transition-colors active:text-white"
      >
        <ChevronLeft className="h-4 w-4" />
        Back
      </button>
      <p className="mb-2 px-3 text-xs font-medium uppercase tracking-wide text-white/40">
        Why are you reporting this video?
      </p>
      {REPORT_REASONS.map(({ value, label }) => (
        <button
          key={value}
          onClick={() => onSelectReason(value)}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-3 transition-colors active:bg-surface-elevated"
        >
          <Flag className="h-5 w-5 text-white/70" />
          <span className="text-sm text-white">{label}</span>
        </button>
      ))}
    </div>
  );
}
