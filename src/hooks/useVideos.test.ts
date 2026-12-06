import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useVideos } from '@/hooks/useVideos';
import { useUserVideos } from '@/hooks/useUserVideos';
import { makeVideo } from '@/test/helpers';
import {
  resetAgeConfirmedLocallyForTesting,
  setAgeConfirmedLocally,
} from '@/lib/ageConfirmation';
import { ageVerificationService } from '@/services/ageVerification';
import {
  _resetAgeMemoryStore,
  AGE_COOKIE_NAME,
  generateAgeToken,
  saveAgeVerification,
} from '../../functions/_lib/ageVerification';
import { _resetRateLimitStore } from '../../functions/_lib/rateLimit';
import { onRequestGet as handleFeedGet, onRequestPost as handleFeedPost } from '../../functions/api/feed/index';
import type { Video } from '@/types';

type QueryCtx = {
  method: string;
  eq: Array<[string, unknown]>;
  in: Array<[string, unknown[]]>;
  range?: [number, number];
};

type TableHandler = (args: QueryCtx) => unknown;

const state = vi.hoisted(() => ({
  handlers: {} as Record<string, (args: { method: string; eq: Array<[string, unknown]>; in: Array<[string, unknown[]]>; range?: [number, number] }) => unknown>,
}));

vi.mock('@/services/supabase', () => {
  const makeBuilder = (table: string) => {
    const ctx = {
      method: 'select',
      eq: [] as Array<[string, unknown]>,
      in: [] as Array<[string, unknown[]]>,
      range: undefined as [number, number] | undefined,
    };
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: (col: string, val: unknown) => {
        ctx.eq.push([col, val]);
        return builder;
      },
      order: () => builder,
      limit: () => builder,
      in: (col: string, vals: unknown[]) => {
        ctx.in.push([col, vals]);
        return builder;
      },
      range: (from: number, to: number) => {
        ctx.range = [from, to];
        return builder;
      },
      delete: () => {
        ctx.method = 'delete';
        return builder;
      },
      insert: () => {
        ctx.method = 'insert';
        return builder;
      },
      update: () => {
        ctx.method = 'update';
        return builder;
      },
      single: () => builder,
      maybeSingle: () => builder,
      then: (resolve: (v: unknown) => void) => {
        const handler = state.handlers[table];
        resolve(handler ? handler(ctx) : { data: null, error: null });
      },
    };
    return builder;
  };

  const clientMock = {
    from: (table: string) => makeBuilder(table),
    rpc: vi.fn(async () => ({ data: [], error: null })),
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } }, error: null })),
      getSession: vi.fn(async () => ({ data: { session: { access_token: 't' } }, error: null })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
      signOut: vi.fn(async () => ({ error: null })),
    },
    storage: {
      from: () => ({
        upload: vi.fn(async () => ({ data: { path: 'p' }, error: null })),
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://s/${path}` } }),
      }),
    },
  };

  return {
    supabase: clientMock,
    publicSupabase: clientMock,
  };
});

const supabaseMock = (await import('@/services/supabase')).supabase as unknown as {
  from: (table: string) => unknown;
  rpc: ReturnType<typeof vi.fn>;
};

function setHandlers(handlers: Record<string, TableHandler>) {
  state.handlers = handlers as typeof state.handlers;
}

const PAGE = 10;
function pageOfVideos(count: number, startIndex = 0): Video[] {
  return Array.from({ length: count }, (_, i) => makeVideo({ id: `v-${startIndex + i}`, status: 'published' }));
}

describe('useVideos (get_feed seam & pagination)', () => {
  beforeEach(() => {
    setHandlers({});
    resetAgeConfirmedLocallyForTesting();
    vi.spyOn(ageVerificationService, 'declareAdult').mockResolvedValue('verified');
    supabaseMock.rpc.mockReset();
    supabaseMock.rpc.mockImplementation(async () => ({ data: [], error: null }));
  });

  it('loads the first page from get_feed without falling back to client table queries', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: pageOfVideos(PAGE), error: null });

    const { result } = renderHook(() => useVideos());
    await act(async () => {
      await result.current.loadVideos(true);
    });

    expect(supabaseMock.rpc).toHaveBeenCalledWith('get_feed', {
      p_limit: PAGE,
      p_session_id: null, // Anonymous before age gate clears -> null session_id
      p_exclude_video_ids: [],
    });
    expect(result.current.videos).toHaveLength(PAGE);
    expect(result.current.initialLoading).toBe(false);
    expect(result.current.hasMore).toBe(true);
  });

  it('appends the next page without duplicating and passes seen IDs to get_feed', async () => {
    setAgeConfirmedLocally();
    supabaseMock.rpc
      .mockResolvedValueOnce({ data: pageOfVideos(PAGE, 0), error: null })
      .mockResolvedValueOnce({ data: pageOfVideos(PAGE, PAGE), error: null });

    const { result } = renderHook(() => useVideos());
    await act(async () => {
      await result.current.loadVideos(true);
    });
    await act(async () => {
      await result.current.loadVideos(false);
    });

    expect(result.current.videos).toHaveLength(PAGE * 2);
    const ids = new Set(result.current.videos.map((v) => v.id));
    expect(ids.size).toBe(PAGE * 2);
    expect(supabaseMock.rpc).toHaveBeenNthCalledWith(
      2,
      'get_feed',
      expect.objectContaining({
        p_limit: PAGE,
        p_session_id: expect.any(String),
        p_exclude_video_ids: expect.arrayContaining(['v-0', 'v-9']),
      }),
    );
  });

  it('marks the feed exhausted when get_feed returns fewer than PAGE_SIZE rows', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: pageOfVideos(3, 0), error: null });

    const { result } = renderHook(() => useVideos());
    await act(async () => {
      await result.current.loadVideos(true);
    });

    expect(result.current.hasMore).toBe(false);
  });

  it('marks the feed empty when get_feed returns no rows', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: [], error: null });

    const { result } = renderHook(() => useVideos());
    await act(async () => {
      await result.current.loadVideos(true);
    });

    expect(result.current.videos).toHaveLength(0);
    expect(result.current.hasMore).toBe(false);
  });

  it('exposes the error message when get_feed fails without running a fallback table query', async () => {
    const videosTableSpy = vi.fn();
    setHandlers({ videos: videosTableSpy });
    supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'connection refused' } });

    const { result } = renderHook(() => useVideos());
    await act(async () => {
      await result.current.loadVideos(true);
    });

    expect(result.current.error).toBe('connection refused');
    expect(videosTableSpy).not.toHaveBeenCalled();
  });

  it('preserves server-defined video order without mutating order in React on recordFeedSignal', async () => {
    const serverOrderedBatch = [
      makeVideo({ id: 'r0', uploader_id: 'u0', status: 'published' }),
      makeVideo({ id: 'r1', uploader_id: 'u1', status: 'published' }),
      makeVideo({ id: 'r2', uploader_id: 'u2', status: 'published' }),
      makeVideo({ id: 'r3', uploader_id: 'u3', status: 'published' }),
      makeVideo({ id: 'r4', uploader_id: 'u4', status: 'published' }),
    ];
    supabaseMock.rpc.mockResolvedValueOnce({ data: serverOrderedBatch, error: null });

    const { result } = renderHook(() => useVideos());
    await act(async () => {
      await result.current.loadVideos(true);
    });

    act(() => {
      result.current.recordFeedSignal(serverOrderedBatch[3], 'fast_skip', 1);
      result.current.recordFeedSignal(serverOrderedBatch[4], 'like', 1);
    });

    // Server order is preserved strictly — zero client-side score mutation in React
    expect(result.current.videos.map((v) => v.id)).toEqual(['r0', 'r1', 'r2', 'r3', 'r4']);
  });
});

describe('useUserVideos (profile content)', () => {
  beforeEach(() => {
    setHandlers({});
  });

  it('returns empty lists for signed-out users', async () => {
    const { result } = renderHook(() => useUserVideos(null));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.uploaded).toEqual([]);
    expect(result.current.liked).toEqual([]);
  });

  it('fetches uploaded and liked videos for a signed-in user', async () => {
    const uploaded = pageOfVideos(2);
    setHandlers({
      videos: (ctx) => {
        if (ctx.eq.some(([col]) => col === 'uploader_id')) {
          return { data: uploaded, error: null };
        }
        return { data: pageOfVideos(1), error: null };
      },
      likes: () => ({ data: [{ video_id: 'v-0' }], error: null }),
    });
    const { result } = renderHook(() => useUserVideos('user-1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.uploaded).toHaveLength(2);
    expect(result.current.liked.length).toBeGreaterThanOrEqual(1);
  });

  it('orders liked videos by most-recently-liked', async () => {
    setHandlers({
      videos: () => ({
        data: [makeVideo({ id: 'a' }), makeVideo({ id: 'b' })],
        error: null,
      }),
      likes: () => ({
        data: [{ video_id: 'b' }, { video_id: 'a' }],
      }),
    });
    const { result } = renderHook(() => useUserVideos('user-1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.liked.map((v) => v.id)).toEqual(['b', 'a']);
  });
});

describe('useVideos (injected & direct video)', () => {
  beforeEach(() => {
    setHandlers({});
    supabaseMock.rpc.mockReset();
    supabaseMock.rpc.mockImplementation(async () => ({ data: [], error: null }));
  });

  it('injects a video into the feed without duplicates', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: pageOfVideos(2), error: null });
    const { result } = renderHook(() => useVideos());
    await act(async () => {
      await result.current.loadVideos(true);
    });

    const newVideo = makeVideo({ id: 'injected-1', title: 'Injected video' });
    act(() => {
      result.current.injectVideo(newVideo);
    });
    expect(result.current.videos[0].id).toBe('injected-1');
    expect(result.current.videos).toHaveLength(3);

    act(() => {
      result.current.injectVideo(newVideo);
    });
    expect(result.current.videos).toHaveLength(3);
  });

  it('loads only published video by id and enriches uploader profile', async () => {
    let observedStatusIn: unknown = null;
    setHandlers({
      videos: (ctx) => {
        const statusFilter = ctx.in.find(([col]) => col === 'status');
        observedStatusIn = statusFilter?.[1] ?? null;
        if (ctx.eq.some(([col, val]) => col === 'id' && val === 'target-1')) {
          return {
            data: makeVideo({ id: 'target-1', uploader_id: 'user-xyz', status: 'published' }),
            error: null,
          };
        }
        return { data: null, error: null };
      },
      profiles: () => ({
        data: { id: 'user-xyz', display_name: 'Kofi Mensah', avatar_url: 'https://avatar.test/kofi.jpg' },
        error: null,
      }),
    });

    const { result } = renderHook(() => useVideos());
    await act(async () => {
      await result.current.loadVideoById('target-1');
    });

    expect(observedStatusIn).toEqual(['published', 'ready']);
    expect(result.current.videos).toHaveLength(1);
    expect(result.current.videos[0].id).toBe('target-1');
    expect(result.current.videos[0].uploader?.display_name).toBe('Kofi Mensah');
  });
});

describe('Edge Seam: /api/feed', () => {
  const env = {
    SUPABASE_URL: 'https://pulse-test.supabase.co',
    SUPABASE_ANON_KEY: 'test-anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
  };

  beforeEach(() => {
    _resetRateLimitStore();
    _resetAgeMemoryStore();
    vi.restoreAllMocks();
  });

  it('blocks personalisation for anonymous guests before the age gate clears', async () => {
    let capturedRpcBody: Record<string, unknown> | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url).includes('/rest/v1/rpc/get_feed')) {
        capturedRpcBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify([
            {
              id: '123e4567-e89b-42d3-a456-426614174000',
              title: 'Accra Street Vibez',
              description: null,
              video_url: 'https://cdn.pulse.video/v1.m3u8',
              thumbnail_url: null,
              duration_seconds: 12,
              uploader_id: 'creator-1',
              uploader_display_name: 'Ama',
              uploader_avatar_url: 'https://cdn.pulse.video/ama.webp',
              is_active: true,
              status: 'published',
              visibility: 'public',
              view_count: 5,
              like_count: 1,
              comment_count: 0,
              share_count: 0,
              created_at: new Date().toISOString(),
              weights_version: 1,
            },
          ]),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const req = new Request('https://pulse.app/api/feed?limit=10&session_id=guest-session-12345');
    const res = await handleFeedGet({ request: req, env });
    expect(res.status).toBe(200);

    const payload = (await res.json()) as { videos: Video[]; personalised: boolean };
    expect(payload.personalised).toBe(false);
    expect(capturedRpcBody).toEqual({
      p_limit: 10,
      p_session_id: null,
      p_user_id: null,
      p_allow_personalise: false,
      p_exclude_video_ids: [],
    });
    expect(payload.videos[0].uploader).toEqual({
      id: 'creator-1',
      display_name: 'Ama',
      avatar_url: 'https://cdn.pulse.video/ama.webp',
    });
  });

  it('enables session personalisation once the age_verified cookie is valid and logs missing-weights fallback', async () => {
    const token = generateAgeToken();
    await saveAgeVerification(token);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    let capturedRpcBody: Record<string, unknown> | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url).includes('/rest/v1/rpc/get_feed')) {
        capturedRpcBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify([
            {
              id: '123e4567-e89b-42d3-a456-426614174001',
              title: 'Kumasi Comedy',
              description: null,
              video_url: 'https://cdn.pulse.video/v2.m3u8',
              thumbnail_url: null,
              duration_seconds: 9,
              uploader_id: 'creator-2',
              uploader_display_name: 'Kojo',
              uploader_avatar_url: null,
              is_active: true,
              status: 'published',
              visibility: 'public',
              view_count: 10,
              like_count: 2,
              comment_count: 0,
              share_count: 0,
              created_at: new Date().toISOString(),
              weights_version: 0, // Fallback code default triggered!
            },
          ]),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const req = new Request('https://pulse.app/api/feed', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `${AGE_COOKIE_NAME}=${token}`,
      },
      body: JSON.stringify({
        limit: 10,
        sessionId: 'verified-session-9999',
        excludeIds: ['123e4567-e89b-42d3-a456-426614174000'],
      }),
    });

    const res = await handleFeedPost({ request: req, env });
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Feed-Weights-Fallback')).toBe('1');
    expect(warnSpy).toHaveBeenCalled();

    const payload = (await res.json()) as { videos: Video[]; personalised: boolean };
    expect(payload.personalised).toBe(true);
    expect(capturedRpcBody).toEqual({
      p_limit: 10,
      p_session_id: 'verified-session-9999',
      p_user_id: null,
      p_allow_personalise: true,
      p_exclude_video_ids: ['123e4567-e89b-42d3-a456-426614174000'],
    });
  });
});
