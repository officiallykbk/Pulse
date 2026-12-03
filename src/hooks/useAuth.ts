import { useState, useEffect, useCallback } from 'react';
import { sessionService } from '@/services/session';
import { supabase } from '@/services/supabase';
import type { UserTier, AuthState } from '@/types';

async function fetchTier(userId: string): Promise<UserTier> {
  const { data: subs } = await supabase
    .from('subscriptions')
    .select('status, expires_at')
    .eq('user_id', userId)
    .eq('status', 'active')
    .order('expires_at', { ascending: false })
    .limit(1);

  const sub = subs?.[0];
  if (sub) {
    if (sub.expires_at) {
      const expires = new Date(sub.expires_at).getTime();
      if (expires > Date.now()) return 'pro';
    } else {
      return 'pro';
    }
  }
  return 'free';
}

export function useAuth(): AuthState & {
  signIn: (email: string, password: string) => Promise<{ error: string | null; authenticated?: boolean }>;
  signUp: (email: string, password: string) => Promise<{ error: string | null; authenticated?: boolean }>;
  signOut: () => Promise<void>;
} {
  const [state, setState] = useState<AuthState>(() => {
    const snap = sessionService.getSnapshot();
    const hasSubAuth = Boolean(supabase.auth?.getSession);
    return {
      user: snap.user,
      tier: snap.tier,
      loading: snap.user ? snap.loading : (hasSubAuth ? true : snap.loading),
    };
  });

  useEffect(() => {
    let cancelled = false;
    let authSeq = 0;

    // Bridge with Supabase auth (allows tests mocking supabase.auth to execute predictably)
    const subAuth = supabase.auth;
    let authUnsubscribe: (() => void) | undefined;

    if (subAuth?.getSession && subAuth?.onAuthStateChange) {
      const initSeq = ++authSeq;
      subAuth.getSession().then(({ data: { session } }) => {
        if (cancelled || initSeq !== authSeq) return;
        if (session?.user) {
          (async () => {
            const tier = await fetchTier(session.user.id);
            if (!cancelled && initSeq === authSeq) {
              setState({
                user: { id: session.user.id, email: session.user.email ?? '' },
                tier,
                loading: false,
              });
            }
          })();
        } else {
          const snap = sessionService.getSnapshot();
          if (snap.user) {
            setState({ user: snap.user, tier: snap.tier, loading: false });
          } else {
            setState({ user: null, tier: 'anonymous', loading: false });
          }
        }
      });

      const { data: listener } = subAuth.onAuthStateChange((_event, session) => {
        if (cancelled) return;
        const eventSeq = ++authSeq;
        (async () => {
          if (session?.user) {
            const tier = await fetchTier(session.user.id);
            if (!cancelled && eventSeq === authSeq) {
              setState({
                user: { id: session.user.id, email: session.user.email ?? '' },
                tier,
                loading: false,
              });
            }
          } else {
            if (!cancelled && eventSeq === authSeq) {
              setState({ user: null, tier: 'anonymous', loading: false });
            }
          }
        })();
      });
      authUnsubscribe = listener.subscription?.unsubscribe;
    }

    // Subscribe to SessionModule
    const sessionUnsubscribe = sessionService.subscribe(() => {
      if (cancelled) return;
      const snap = sessionService.getSnapshot();
      setState((prev) => {
        // Only retain previous user if sessionService is still bootstrapping/loading
        if (!snap.user && prev.user && snap.loading) {
          return prev;
        }
        return {
          user: snap.user,
          tier: snap.tier,
          loading: snap.loading,
        };
      });
    });

    sessionService.bootstrap().catch(() => {});

    return () => {
      cancelled = true;
      authUnsubscribe?.();
      sessionUnsubscribe();
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    if (supabase.auth?.signInWithPassword) {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) return { error: error.message };
      // The compatibility auth client already delegates to sessionService.
      return { error: null };
    }
    const res = await sessionService.signIn(email, password);
    return { error: res.error };
  }, []);

  const signUp = useCallback(async (email: string, password: string) => {
    if (supabase.auth?.signUp) {
      const { error } = await supabase.auth.signUp({ email, password });
      if (error) return { error: error.message };
      const { data: { user } } = await supabase.auth.getUser();
      return { error: null, authenticated: Boolean(user) };
    }
    const res = await sessionService.signUp(email, password);
    return { error: res.error, authenticated: Boolean(res.user) };
  }, []);

  const signOut = useCallback(async () => {
    setState({ user: null, tier: 'anonymous', loading: false });
    if (supabase.auth?.signOut) {
      await supabase.auth.signOut();
    } else {
      await sessionService.signOut();
    }
  }, []);

  return { ...state, signIn, signUp, signOut };
}
