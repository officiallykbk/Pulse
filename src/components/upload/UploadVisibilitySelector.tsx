import { AlertTriangle, Globe, Lock } from 'lucide-react';
import type { VideoVisibility } from '@/types';

interface UploadVisibilitySelectorProps {
  visibility: VideoVisibility;
  onChange: (visibility: VideoVisibility) => void;
}

const VISIBILITY_OPTIONS: {
  value: VideoVisibility;
  label: string;
  sublabel: string;
  Icon: typeof Globe;
}[] = [
  { value: 'public', label: 'Public', sublabel: 'Feed', Icon: Globe },
  { value: 'private', label: 'Private', sublabel: 'Only you', Icon: Lock },
  { value: 'age_restricted', label: '18+ Only', sublabel: 'Restricted', Icon: AlertTriangle },
];

/** Three-option audience visibility selector for video uploads. */
export function UploadVisibilitySelector({ visibility, onChange }: UploadVisibilitySelectorProps) {
  return (
    <div>
      <label className="mb-1.5 block text-sm font-medium text-white/80">Visibility</label>
      <div className="grid grid-cols-3 gap-2">
        {VISIBILITY_OPTIONS.map(({ value, label, sublabel, Icon }) => {
          const selected = visibility === value;
          return (
            <button
              key={value}
              type="button"
              onClick={() => onChange(value)}
              className={`flex flex-col items-center justify-center rounded-xl p-2.5 text-center transition-all ${
                selected
                  ? 'border border-accent bg-accent/15 text-white'
                  : 'border border-white/10 bg-surface-raised text-white/60 hover:text-white'
              }`}
            >
              <Icon className={`mb-1 h-4 w-4 ${selected ? 'text-accent' : 'text-white/40'}`} />
              <span className="text-xs font-semibold">{label}</span>
              <span className="text-[10px] text-white/40">{sublabel}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
