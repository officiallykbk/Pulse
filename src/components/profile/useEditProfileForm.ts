import { useEffect, useState } from 'react';
import { supabase } from '@/services/supabase';
import type { Profile } from '@/types';
import { compressImage, MAX_AVATAR_BYTES } from './avatarUtils';

interface UseEditProfileFormOptions {
  onSaved: (displayName: string) => void;
}

/** Form state, uniqueness verification, avatar uploading, and profile update logic. */
export function useEditProfileForm({ onSaved }: UseEditProfileFormOptions) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [bio, setBio] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameCheck, setNameCheck] = useState<'idle' | 'taken' | 'ok'>('idle');

  useEffect(() => {
    supabase.auth.getUser().then(async ({ data: { user } }) => {
      if (!user) return;
      const { data } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .maybeSingle();
      if (data) {
        setProfile(data);
        setDisplayName(data.display_name ?? '');
        setBio(data.bio ?? '');
        setExternalUrl(data.external_url ?? '');
        setAvatarPreview(data.avatar_url ?? null);
      }
    });
  }, []);

  useEffect(() => {
    if (!displayName.trim() || (profile && displayName.trim() === (profile.display_name ?? ''))) {
      setNameCheck('idle');
      return;
    }
    const timeout = setTimeout(async () => {
      const { data } = await supabase
        .from('profiles')
        .select('id')
        .eq('display_name', displayName.trim())
        .maybeSingle();
      setNameCheck(data && (!profile || data.id !== profile.id) ? 'taken' : 'ok');
    }, 400);
    return () => clearTimeout(timeout);
  }, [displayName, profile]);

  const handleSelectAvatar = (file: File) => {
    setError(null);
    setAvatarFile(file);
    setAvatarPreview(URL.createObjectURL(file));
  };

  const handleSave = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      setError('Not signed in');
      return;
    }
    if (nameCheck === 'taken') {
      setError('That display name is already taken');
      return;
    }

    const cleanExternalUrl = externalUrl.trim();
    if (cleanExternalUrl) {
      let validHttps = false;
      try {
        const parsed = new URL(cleanExternalUrl);
        validHttps =
          parsed.protocol === 'https:' &&
          parsed.hostname.includes('.') &&
          !/\s/.test(cleanExternalUrl);
      } catch {
        validHttps = false;
      }
      if (!validHttps) {
        setError('Enter a valid https:// link (e.g. https://wa.me/233241234567)');
        return;
      }
    }

    setSaving(true);
    setError(null);

    let avatarUrl: string | undefined;
    if (avatarFile) {
      try {
        const compressed = await compressImage(avatarFile);
        if (compressed.size > MAX_AVATAR_BYTES) {
          setError('Avatar too large after compression — try a smaller image');
          setSaving(false);
          return;
        }
        const ext = 'jpg';
        const path = `${user.id}/avatar.${ext}`;
        const { error: uploadError } = await supabase.storage
          .from('avatars')
          .upload(path, compressed, { contentType: 'image/jpeg', upsert: true });
        if (uploadError) throw uploadError;
        const { data: { publicUrl } } = supabase.storage.from('avatars').getPublicUrl(path);
        avatarUrl = `${publicUrl}?v=${Date.now()}`;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Avatar upload failed');
        setSaving(false);
        return;
      }
    }

    const updates: Record<string, unknown> = {
      display_name: displayName.trim() || null,
      bio: bio.trim() || null,
      external_url: cleanExternalUrl || null,
    };
    if (avatarUrl) updates.avatar_url = avatarUrl;

    const { error: updateError } = await supabase
      .from('profiles')
      .update(updates)
      .eq('id', user.id);

    setSaving(false);

    if (updateError) {
      setError(updateError.message);
      return;
    }

    onSaved(displayName.trim());
  };

  const dirty =
    (profile ? displayName !== (profile.display_name ?? '') : displayName !== '') ||
    (profile ? bio !== (profile.bio ?? '') : bio !== '') ||
    (profile ? externalUrl !== (profile.external_url ?? '') : externalUrl !== '') ||
    avatarFile !== null;

  return {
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
  };
}
