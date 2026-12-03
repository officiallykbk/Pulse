import { Play, Save } from 'lucide-react';
import type { AppSettings } from '@/lib/settings';

interface PlaybackSettingsSectionProps {
  dataSaver: boolean;
  autoplay: boolean;
  onUpdate: (patch: Partial<AppSettings>) => void;
}

/** Toggles for data saver mode and autoplay behavior. */
export function PlaybackSettingsSection({
  dataSaver,
  autoplay,
  onUpdate,
}: PlaybackSettingsSectionProps) {
  return (
    <>
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/40">Playback</h2>
      <div className="mb-6 divide-y divide-white/5 rounded-card bg-surface-raised">
        <label className="flex cursor-pointer items-center justify-between px-4 py-4">
          <div className="flex items-center gap-3">
            <Save className="h-5 w-5 text-white/60" />
            <div>
              <p className="text-sm font-medium text-white">Data Saver Mode</p>
              <p className="text-xs text-white/40">Lower video quality to save data</p>
            </div>
          </div>
          <input
            type="checkbox"
            checked={dataSaver}
            onChange={(e) => onUpdate({ dataSaver: e.target.checked })}
            className="h-5 w-5 accent-[#E50914]"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between px-4 py-4">
          <div className="flex items-center gap-3">
            <Play className="h-5 w-5 text-white/60" />
            <div>
              <p className="text-sm font-medium text-white">Auto-play Videos</p>
              <p className="text-xs text-white/40">Play videos automatically in the feed</p>
            </div>
          </div>
          <input
            type="checkbox"
            checked={autoplay}
            onChange={(e) => onUpdate({ autoplay: e.target.checked })}
            className="h-5 w-5 accent-[#E50914]"
          />
        </label>
      </div>
    </>
  );
}
