import { useEffect, useState } from 'react';
import { supabase } from '@/services/supabase';

interface UseCommentSheetEffectsOptions {
  open: boolean;
  authRevision: number;
}

/** Manages modal focus-trapping, visual viewport sizing, body scroll lock, and current user ban status. */
export function useCommentSheetEffects({
  open,
  authRevision,
}: UseCommentSheetEffectsOptions) {
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [isBanned, setIsBanned] = useState(false);
  const [banReason, setBanReason] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;

    setCurrentUserId(null);
    setIsBanned(false);
    setBanReason(null);
    let active = true;
    const previousBodyOverflow = document.body.style.overflow;
    const previousViewportHeight = document.documentElement.style.getPropertyValue('--pulse-visual-viewport-height');
    const previousViewportTop = document.documentElement.style.getPropertyValue('--pulse-visual-viewport-top');
    document.body.style.overflow = 'hidden';
    document.body.classList.add('pulse-comments-open');

    const syncVisualViewport = () => {
      const viewport = window.visualViewport;
      document.documentElement.style.setProperty(
        '--pulse-visual-viewport-height',
        `${Math.round(viewport?.height ?? window.innerHeight)}px`,
      );
      document.documentElement.style.setProperty(
        '--pulse-visual-viewport-top',
        `${Math.round(viewport?.offsetTop ?? 0)}px`,
      );
    };
    syncVisualViewport();
    window.visualViewport?.addEventListener('resize', syncVisualViewport);
    window.visualViewport?.addEventListener('scroll', syncVisualViewport);

    void supabase.auth.getUser().then(async ({ data: { user } }) => {
      if (!active) return;
      setCurrentUserId(user?.id ?? null);
      if (user && typeof supabase.from === 'function') {
        const { data: profile } = await supabase
          .from('profiles')
          .select('is_banned, ban_reason')
          .eq('id', user.id)
          .maybeSingle();
        if (active && profile?.is_banned) {
          setIsBanned(true);
          setBanReason(profile.ban_reason || null);
        }
      }
    });

    return () => {
      active = false;
      window.visualViewport?.removeEventListener('resize', syncVisualViewport);
      window.visualViewport?.removeEventListener('scroll', syncVisualViewport);
      document.body.style.overflow = previousBodyOverflow;
      document.body.classList.remove('pulse-comments-open');
      if (previousViewportHeight) {
        document.documentElement.style.setProperty('--pulse-visual-viewport-height', previousViewportHeight);
      } else {
        document.documentElement.style.removeProperty('--pulse-visual-viewport-height');
      }
      if (previousViewportTop) {
        document.documentElement.style.setProperty('--pulse-visual-viewport-top', previousViewportTop);
      } else {
        document.documentElement.style.removeProperty('--pulse-visual-viewport-top');
      }
    };
  }, [open, authRevision]);

  return { currentUserId, isBanned, banReason };
}
