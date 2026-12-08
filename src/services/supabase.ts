import { publicSupabase } from './publicSupabase';
import { accountSupabase } from './accountSupabase';
import { sessionService } from './session';
import { fetchWithTimeout } from '@/lib/safeFetch';

function getSameOriginFeedUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/api/feed`;
  }
  return 'http://localhost:5173/api/feed';
}

async function callServerFeedSeam(args?: Record<string, unknown>, mode: 'for_you' | 'following' = 'for_you') {
  const limit = typeof args?.p_limit === 'number' ? args.p_limit : 10;
  const sessionId = typeof args?.p_session_id === 'string' ? args.p_session_id : null;
  const cursorCreatedAt = typeof args?.p_cursor_created_at === 'string' ? args.p_cursor_created_at : null;
  const cursorId = typeof args?.p_cursor_id === 'string' ? args.p_cursor_id : null;
  const excludeIds = Array.isArray(args?.p_exclude_video_ids)
    ? (args.p_exclude_video_ids as string[])
    : [];

  const baseUrl = getSameOriginFeedUrl();
  const usePost = mode === 'for_you' && excludeIds.length > 0;

  const response = usePost
    ? await fetchWithTimeout(baseUrl, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          mode,
          limit,
          sessionId,
          excludeIds,
        }),
      })
    : await fetchWithTimeout(
        (() => {
          const url = new URL(baseUrl);
          if (mode === 'following') url.searchParams.set('mode', 'following');
          url.searchParams.set('limit', String(limit));
          if (sessionId && mode === 'for_you') url.searchParams.set('session_id', sessionId);
          if (cursorCreatedAt && mode === 'following') url.searchParams.set('cursor', cursorCreatedAt);
          if (cursorId && mode === 'following') url.searchParams.set('cursor_id', cursorId);
          return url.toString();
        })(),
        {
          method: 'GET',
          credentials: 'same-origin',
          headers: { Accept: 'application/json' },
        },
      );

  const payload = (await response.json().catch(() => ({}))) as {
    videos?: unknown[];
    error?: string;
  };

  if (!response.ok) {
    return {
      data: null,
      error: { message: payload.error || `Feed request failed (${response.status})` },
    };
  }

  return {
    data: Array.isArray(payload.videos) ? payload.videos : [],
    error: null,
  };
}

/**
 * Temporary compatibility export for Supabase.
 * - persistSession is disabled so access/refresh tokens NEVER enter Web Storage.
 * - Account mutations route through accountSupabase (same-origin proxy with HttpOnly cookies).
 * - Public reads route directly to Supabase with the anon key.
 * - auth namespace forwards to the Session module and never returns tokens.
 */
export const supabase = {
  ...publicSupabase,
  from: (table: string) => {
    const strictAccountTables = [
      'likes',
      'follows',
      'comment_likes',
      'saved_videos',
      'video_watch_progress',
      'video_viewing_insights',
      'users',
      'subscriptions',
      'feedback',
      'reports',
      'notifications',
      'creator_payout_profiles',
      'creator_payout_requests',
      'creator_tips',
      'user_blocks',
    ];
    const sharedTables = ['profiles', 'comments', 'videos'];
    const isSignedIn = Boolean(sessionService.getSnapshot().user);

    if (strictAccountTables.includes(table) || (isSignedIn && sharedTables.includes(table))) {
      return accountSupabase.from(table);
    }
    return publicSupabase.from(table);
  },
  rpc: (fn: string, args?: Record<string, unknown>) => {
    if (fn === 'get_feed') {
      return callServerFeedSeam(args, 'for_you') as unknown as ReturnType<typeof publicSupabase.rpc>;
    }
    if (fn === 'get_following_feed') {
      return callServerFeedSeam(args, 'following') as unknown as ReturnType<typeof publicSupabase.rpc>;
    }

    const strictAccountRpcs = [
      'record_watch_progress',
      'claim_video_job',
      'increment_view_count',
      'increment_share_count',
      'record_video_viewing_insight',
      'save_video_watch_progress',
      'get_creator_studio_overview',
      'get_creator_video_insights',
      'get_creator_payout_summary',
      'request_creator_payout',
      'process_creator_payout_request',
      'run_automated_content_triage',
      'get_unread_notification_count',
      'mark_notifications_read',
    ];
    const sharedRpcs = ['get_comment_reactions', 'search_public_creators', 'search_public_videos'];
    const isSignedIn = Boolean(sessionService.getSnapshot().user);

    if (strictAccountRpcs.includes(fn) || (isSignedIn && sharedRpcs.includes(fn))) {
      return accountSupabase.rpc(fn, args);
    }
    return publicSupabase.rpc(fn, args);
  },
  auth: {
    getUser: async () => {
      const snap = sessionService.getSnapshot();
      return { data: { user: snap.user }, error: null };
    },
    getSession: async () => {
      const snap = sessionService.getSnapshot();
      return {
        data: {
          session: snap.user
            ? ({
                user: snap.user,
                access_token: '',
              } as { user: typeof snap.user; access_token?: string })
            : null,
        },
        error: null,
      };
    },
    onAuthStateChange: (callback: (event: string, session: { user: { id: string; email?: string } } | null) => void) => {
      let lastUserId: string | null = sessionService.getSnapshot().user?.id ?? null;
      const unsubscribe = sessionService.subscribe(() => {
        const snap = sessionService.getSnapshot();
        const currentUserId = snap.user?.id ?? null;
        if (currentUserId !== lastUserId) {
          lastUserId = currentUserId;
          callback(
            currentUserId ? 'SIGNED_IN' : 'SIGNED_OUT',
            snap.user ? { user: { id: snap.user.id, email: snap.user.email } } : null
          );
        }
      });
      return { data: { subscription: { unsubscribe } } };
    },
    signInWithPassword: async (credentials: { email: string; password?: string }) => {
      const res = await sessionService.signIn(credentials.email, credentials.password || '');
      return { error: res.error ? { message: res.error } : null };
    },
    signUp: async (credentials: { email: string; password?: string }) => {
      const res = await sessionService.signUp(credentials.email, credentials.password || '');
      return { error: res.error ? { message: res.error } : null };
    },
    signOut: async () => {
      await sessionService.signOut();
      return { error: null };
    },
  },
};

export { publicSupabase, accountSupabase };
