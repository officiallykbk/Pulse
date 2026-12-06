import { AlertCircle, ArrowLeft, Check, Loader2 } from 'lucide-react';
import { AvatarPicker } from './profile/AvatarPicker';
import { useEditProfileForm } from './profile/useEditProfileForm';
import { UsernameStylePicker } from './profile/UsernameStylePicker';

interface EditProfileScreenProps {
  onBack: () => void;
  onSaved: (displayName: string) => void;
}

/** Form screen for editing display name, selecting Ghanaian name suggestions, updating bio, and uploading an avatar. */
export function EditProfileScreen({ onBack, onSaved }: EditProfileScreenProps) {
  const {
    profile,
    displayName,
    setDisplayName,
    bio,
    setBio,
    externalUrl,
    setExternalUrl,
    avatarPreview,
    saving,
    error,
    setError,
    nameCheck,
    dirty,
    handleSelectAvatar,
    handleSave,
  } = useEditProfileForm({ onSaved });

  return (
    <div
      className="h-full overflow-y-auto overscroll-y-contain bg-black px-4 pb-24"
      style={{ paddingTop: 'max(1.5rem, env(safe-area-inset-top))' }}
    >
      <div className="mx-auto max-w-sm">
        <div className="mb-6 flex items-center gap-3">
          <button
            onClick={onBack}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-raised transition-colors active:bg-surface-elevated"
          >
            <ArrowLeft className="h-5 w-5 text-white" />
          </button>
          <h1 className="text-xl font-bold text-white">Edit Profile</h1>
        </div>

        <AvatarPicker
          avatarPreview={avatarPreview}
          displayName={displayName}
          fallbackName={profile?.display_name}
          onSelectAvatar={handleSelectAvatar}
          onError={setError}
        />

        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-white/80">Display Name</label>
            <div className="relative">
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={30}
                placeholder="How should we show you?"
                className="w-full rounded-lg bg-surface-raised px-4 py-3 pr-10 text-white placeholder-white/30 outline-none ring-1 ring-white/10 focus:ring-accent"
              />
              {nameCheck === 'taken' && (
                <AlertCircle className="absolute right-3 top-1/2 h-5 w-5 -translate-y-1/2 text-error" />
              )}
              {nameCheck === 'ok' && (
                <Check className="absolute right-3 top-1/2 h-5 w-5 -translate-y-1/2 text-success" />
              )}
            </div>
            {nameCheck === 'taken' && (
              <p className="mt-1 text-xs text-error">That name is taken</p>
            )}

            <UsernameStylePicker
              displayName={displayName}
              onSelectDisplayName={setDisplayName}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-medium text-white/80">Bio</label>
            <textarea
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              rows={3}
              maxLength={160}
              placeholder="Accra. Short films. Good vibes."
              className="w-full rounded-lg bg-surface-raised px-4 py-3 text-white placeholder-white/30 outline-none ring-1 ring-white/10 focus:ring-accent"
            />
            <p className="mt-1 text-right text-xs text-white/30">{bio.length}/160</p>
          </div>

          <div>
            <label htmlFor="edit-profile-link" className="mb-1.5 block text-sm font-medium text-white/80">
              Website or WhatsApp Link
            </label>
            <input
              id="edit-profile-link"
              type="url"
              value={externalUrl}
              onChange={(e) => setExternalUrl(e.target.value)}
              maxLength={200}
              placeholder="https://wa.me/233... or https://yoursite.com"
              className="w-full rounded-lg bg-surface-raised px-4 py-3 text-sm text-white placeholder-white/30 outline-none ring-1 ring-white/10 focus:ring-accent"
            />
            <p className="mt-1 text-[11px] text-white/35">Shown as a clickable button on your public channel.</p>
          </div>

          {error && (
            <p className="rounded-lg bg-error/15 px-3 py-2 text-sm text-error">{error}</p>
          )}

          <button
            onClick={() => void handleSave()}
            disabled={saving || !dirty || nameCheck === 'taken'}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-accent py-3.5 font-semibold text-white transition-colors active:bg-accent-hover disabled:opacity-40"
          >
            {saving && <Loader2 className="h-5 w-5 animate-spin" />}
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </div>
    </div>
  );
}
