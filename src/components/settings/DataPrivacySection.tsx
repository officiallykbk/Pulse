import { Download, Info, Trash2 } from 'lucide-react';

interface DataPrivacySectionProps {
  viewingInsights: boolean;
  savingInsightsConsent: boolean;
  signedIn: boolean;
  exporting: boolean;
  onUpdateViewingInsights: (enabled: boolean) => void;
  onExport: () => void;
  onRequestDelete: () => void;
  onRequireAuth: () => void;
}

/** Privacy consent, personal data export, and account deletion controls. */
export function DataPrivacySection({
  viewingInsights,
  savingInsightsConsent,
  signedIn,
  exporting,
  onUpdateViewingInsights,
  onExport,
  onRequestDelete,
  onRequireAuth,
}: DataPrivacySectionProps) {
  return (
    <>
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/40">Privacy & personalization</h2>
      <div className="mb-6 divide-y divide-white/5 rounded-card bg-surface-raised">
        <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-4">
          <div className="flex items-center gap-3">
            <Info className="h-5 w-5 shrink-0 text-white/60" />
            <div>
              <p className="text-sm font-medium text-white">Help improve recommendations</p>
              <p className="mt-0.5 max-w-xs text-xs leading-relaxed text-white/40">
                Share one account-linked viewing summary per video session. Covered by a 90-day cleanup policy,
                off by default, and not currently used to rank your feed.
              </p>
            </div>
          </div>
          <input
            type="checkbox"
            checked={viewingInsights}
            onChange={(event) => onUpdateViewingInsights(event.target.checked)}
            disabled={savingInsightsConsent}
            className="h-5 w-5 shrink-0 accent-[#E50914] disabled:opacity-50"
          />
        </label>
      </div>

      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/40">Data & Privacy</h2>
      <div className="mb-6 divide-y divide-white/5 rounded-card bg-surface-raised">
        <button
          onClick={signedIn ? onExport : onRequireAuth}
          disabled={exporting}
          className="flex w-full items-center gap-3 px-4 py-4 text-left transition-colors active:bg-surface-elevated"
        >
          <Download className="h-5 w-5 text-white/60" />
          <div>
            <p className="text-sm font-medium text-white">Export My Data</p>
            <p className="text-xs text-white/40">
              {signedIn ? (exporting ? 'Preparing download...' : 'Download a copy of your data') : 'Sign in to export your data'}
            </p>
          </div>
        </button>

        <button
          onClick={signedIn ? onRequestDelete : onRequireAuth}
          className="flex w-full items-center gap-3 px-4 py-4 text-left transition-colors active:bg-surface-elevated"
        >
          <Trash2 className="h-5 w-5 text-error" />
          <div>
            <p className="text-sm font-medium text-error">Delete Account</p>
            <p className="text-xs text-white/40">
              {signedIn ? 'Permanently remove your content and account' : 'Sign in first'}
            </p>
          </div>
        </button>
      </div>
    </>
  );
}
