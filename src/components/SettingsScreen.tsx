import { ArrowLeft, Flag, LogIn, Shield } from 'lucide-react';
import type { UserTier } from '@/types';
import { AboutSection } from './settings/AboutSection';
import { BlockedAccountsSection } from './settings/BlockedAccountsSection';
import { DataPrivacySection } from './settings/DataPrivacySection';
import { DeleteAccountModal } from './settings/DeleteAccountModal';
import { PlaybackSettingsSection } from './settings/PlaybackSettingsSection';
import { useSettingsState } from './settings/useSettingsState';

interface SettingsScreenProps {
  tier: UserTier;
  onBack: () => void;
  onRequireAuth: () => void;
  onSignOut: () => void;
  onDeleted: () => void;
  onOpenTerms?: () => void;
  onOpenPrivacy?: () => void;
  onOpenAdmin?: () => void;
  onOpenSafety?: () => void;
  onOpenSupport?: () => void;
}

/** Settings screen for managing playback preferences, privacy consent, data export, and admin tools. */
export function SettingsScreen({
  tier,
  onBack,
  onRequireAuth,
  onDeleted,
  onOpenTerms,
  onOpenPrivacy,
  onOpenAdmin,
  onOpenSafety,
  onOpenSupport,
}: SettingsScreenProps) {
  const {
    settings,
    update,
    confirmDelete,
    setConfirmDelete,
    deleting,
    deleteError,
    exporting,
    signedIn,
    isAdmin,
    savingInsightsConsent,
    updateViewingInsights,
    handleExport,
    handleDelete,
  } = useSettingsState({ onRequireAuth, onDeleted });

  return (
    <div
      className="h-full overflow-y-auto overscroll-y-contain bg-black px-4 pb-24"
      style={{ paddingTop: 'max(1.5rem, env(safe-area-inset-top))' }}
    >
      <div className="mx-auto max-w-sm">
        <div className="mb-6 flex items-center gap-3">
          <button
            onClick={onBack}
            aria-label="Go back"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-raised transition-colors active:bg-surface-elevated"
          >
            <ArrowLeft className="h-5 w-5 text-white" />
          </button>
          <h1 className="text-xl font-bold text-white">Settings</h1>
        </div>

        <PlaybackSettingsSection
          dataSaver={settings.dataSaver}
          autoplay={settings.autoplay}
          onUpdate={update}
        />

        <DataPrivacySection
          viewingInsights={settings.viewingInsights}
          savingInsightsConsent={savingInsightsConsent}
          signedIn={signedIn}
          exporting={exporting}
          onUpdateViewingInsights={(enabled) => void updateViewingInsights(enabled)}
          onExport={() => void handleExport()}
          onRequestDelete={() => setConfirmDelete(true)}
          onRequireAuth={onRequireAuth}
        />

        <BlockedAccountsSection signedIn={signedIn} />

        {onOpenSafety && (
          <>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/40">Safety</h2>
            <div className="mb-6 overflow-hidden rounded-card bg-surface-raised">
              <button
                type="button"
                onClick={onOpenSafety}
                className="flex w-full items-center gap-3 px-4 py-4 text-left transition-colors active:bg-surface-elevated"
              >
                <Flag className="h-5 w-5 text-accent" />
                <div>
                  <p className="text-sm font-medium text-white">Safety and Reports</p>
                  <p className="text-xs text-white/40">View report references and review status</p>
                </div>
              </button>
            </div>
          </>
        )}

        {isAdmin && onOpenAdmin && (
          <>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/40">Administration</h2>
            <div className="mb-6 rounded-card bg-surface-raised overflow-hidden">
              <button
                data-testid="admin-dashboard-btn"
                onClick={onOpenAdmin}
                className="flex w-full items-center justify-between px-4 py-4 text-left transition-colors active:bg-surface-elevated hover:bg-white/[0.02]"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/15 text-accent">
                    <Shield className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-white">Admin Moderation Console</p>
                    <p className="text-xs text-white/40">Approve uploads, moderate comments, manage bans</p>
                  </div>
                </div>
                <span className="rounded-full bg-accent/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-accent">
                  Admin
                </span>
              </button>
            </div>
          </>
        )}

        <AboutSection
          onOpenTerms={onOpenTerms}
          onOpenPrivacy={onOpenPrivacy}
          onOpenSupport={onOpenSupport}
        />

        {!signedIn && tier === 'anonymous' && (
          <button
            onClick={onRequireAuth}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-accent py-3.5 font-semibold text-white transition-colors active:bg-accent-hover"
          >
            <LogIn className="h-5 w-5" />
            Sign In to Manage Settings
          </button>
        )}

        <DeleteAccountModal
          open={confirmDelete}
          deleting={deleting}
          deleteError={deleteError}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => void handleDelete()}
        />
      </div>
    </div>
  );
}
