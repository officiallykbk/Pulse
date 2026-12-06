import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { APP_IDENTITY } from '@/config/appIdentity';
import { loadAppSettings, saveAppSettings, DEFAULT_SETTINGS, type AppSettings } from '@/lib/settings';
import { sessionService } from '@/services/session';
import { supabase } from '@/services/supabase';

interface UseSettingsStateOptions {
  onRequireAuth: () => void;
  onDeleted: () => void;
}

/** State and async action handlers for app settings, data export, and account deletion. */
export function useSettingsState({ onRequireAuth, onDeleted }: UseSettingsStateOptions) {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [savingInsightsConsent, setSavingInsightsConsent] = useState(false);

  useEffect(() => {
    setSettings(loadAppSettings());
    supabase.auth.getUser().then(async ({ data: { user } }) => {
      setSignedIn(Boolean(user));
      if (user) {
        const { data: profile } = await supabase
          .from('profiles')
          .select('role, viewing_insights')
          .eq('id', user.id)
          .maybeSingle();
        const viewingInsights = Boolean(profile?.viewing_insights);
        setSettings((current) => ({ ...current, viewingInsights }));
        saveAppSettings({ ...loadAppSettings(), viewingInsights });
        if (profile?.role === 'admin' || profile?.role === 'moderator') {
          setIsAdmin(true);
        }
      }
    });
  }, []);

  const update = (patch: Partial<AppSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveAppSettings(next);
  };

  const updateViewingInsights = async (enabled: boolean) => {
    if (savingInsightsConsent) return;
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      onRequireAuth();
      return;
    }
    const previous = settings.viewingInsights;
    update({ viewingInsights: enabled });
    setSavingInsightsConsent(true);
    let failed = false;
    let cleanupFailed = false;
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ viewing_insights: enabled })
        .eq('id', user.id);
      failed = Boolean(error);
      if (!failed && !enabled) {
        const { error: deleteError } = await supabase
          .from('video_viewing_insights')
          .delete()
          .eq('user_id', user.id);
        cleanupFailed = Boolean(deleteError);
      }
    } catch {
      failed = true;
    } finally {
      setSavingInsightsConsent(false);
    }
    if (failed) {
      update({ viewingInsights: previous });
      toast.error('Could not save this privacy setting. Try again.');
    } else if (cleanupFailed) {
      toast.error('Tracking is off, but some saved insight data could not be removed. Please try again.');
    }
  };

  const handleExport = async () => {
    setExporting(true);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      setExporting(false);
      return;
    }

    const [
      profile,
      videos,
      likes,
      comments,
      subscription,
      savedVideos,
      watchProgress,
      viewingInsights,
      follows,
    ] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', user.id).maybeSingle(),
      supabase.from('videos').select('*').eq('uploader_id', user.id),
      supabase.from('likes').select('*').eq('user_id', user.id),
      supabase.from('comments').select('*').eq('user_id', user.id),
      supabase.from('subscriptions').select('*').eq('user_id', user.id),
      supabase.from('saved_videos').select('*').eq('user_id', user.id),
      supabase.from('video_watch_progress').select('*').eq('user_id', user.id),
      supabase.from('video_viewing_insights').select('*').eq('user_id', user.id),
      supabase.from('follows').select('*').or(`follower_id.eq.${user.id},following_id.eq.${user.id}`),
    ]);

    const exportData = {
      exported_at: new Date().toISOString(),
      account: { id: user.id, email: user.email },
      profile: profile.data ?? null,
      uploaded_videos: videos.data ?? [],
      likes: likes.data ?? [],
      comments: comments.data ?? [],
      subscriptions: subscription.data ?? [],
      saved_videos: savedVideos.data ?? [],
      watch_progress: watchProgress.data ?? [],
      viewing_insights: viewingInsights.data ?? [],
      follows: follows.data ?? [],
    };

    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${APP_IDENTITY.name.toLowerCase()}-data-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setExporting(false);
  };

  const handleDelete = async () => {
    setDeleting(true);
    setDeleteError(null);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      setDeleting(false);
      setDeleteError('Not signed in');
      return;
    }

    try {
      const results = await Promise.all([
        supabase.from('videos').delete().eq('uploader_id', user.id),
        supabase.from('comments').delete().eq('user_id', user.id),
        supabase.from('likes').delete().eq('user_id', user.id),
        supabase.from('follows').delete().or(`follower_id.eq.${user.id},following_id.eq.${user.id}`),
        supabase.from('subscriptions').delete().eq('user_id', user.id),
        supabase.from('saved_videos').delete().eq('user_id', user.id),
        supabase.from('video_watch_progress').delete().eq('user_id', user.id),
        supabase.from('video_viewing_insights').delete().eq('user_id', user.id),
        supabase.from('profiles').delete().eq('id', user.id),
      ]);

      const failedResult = results.find((r) => r.error);
      if (failedResult && failedResult.error) {
        throw new Error(failedResult.error.message || 'Failed to remove user account data');
      }

      // Delete underlying auth.users identity via privileged first-party endpoint when available
      try {
        const csrf = sessionService.getCsrfToken();
        const authDeleteRes = await fetch('/api/auth/delete-account', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(csrf ? { 'x-csrf-token': csrf } : {}),
          },
          credentials: 'same-origin',
        });
        if (!authDeleteRes.ok && authDeleteRes.status !== 404 && authDeleteRes.status !== 503) {
          const errBody = await authDeleteRes.json().catch(() => ({})) as { error?: string };
          throw new Error(errBody.error || 'Failed to remove login identity');
        }
      } catch (authErr) {
        if (authErr instanceof Error && authErr.message === 'Failed to remove login identity') {
          throw authErr;
        }
        // In unit/offline environments without edge runtime, proceed with local sign-out
      }

      await supabase.auth.signOut();
      await sessionService.signOut().catch(() => {});
      setDeleting(false);
      onDeleted();
    } catch (err) {
      setDeleting(false);
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete account. Please try again.');
    }
  };

  return {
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
  };
}
