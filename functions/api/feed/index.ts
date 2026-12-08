/**
 * GET / POST /api/feed
 *
 * Server-side feed seam for Pulse.
 *
 * Responsibilities:
 * 1. Resolves optional signed-in user identity from HttpOnly cookies (__Host-pulse_access).
 * 2. Verifies anonymous 18+ age-gate cookie (age_verified) before allowing any
 *    personalised ranking or session tracking for anonymous guests.
 * 3. Calls PostgreSQL `public.get_feed` exclusively via `service_role` (EXECUTE is
 *    revoked from `anon` and `authenticated` so browsers can never pass weights or
 *    impersonate another user).
 * 4. Logs an explicit server warning whenever `weights_version === 0` indicates the
 *    database fell back to hardcoded weights due to a missing active `feed_weights` row.
 * 5. Returns enriched video rows (including uploader display_name & avatar_url) in a
 *    single HTTP round-trip for 3G Android efficiency.
 */

import { jsonResponse, errorResponse } from '../../_lib/http';
import { resolveSession } from '../../_lib/session';
import {
  getAgeTokenFromRequest,
  verifyAgeToken,
  type KVNamespaceLike,
} from '../../_lib/ageVerification';
import { checkRateLimit, getClientIp, buildRateLimitResponse } from '../../_lib/rateLimit';
import { safeError, safeWarn } from '../../_lib/logger';

interface Env {
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  AGE_VERIFICATIONS?: KVNamespaceLike;
  RATE_LIMITS?: KVNamespaceLike;
}

interface FeedRequestPayload {
  mode: 'for_you' | 'following';
  limit?: number;
  sessionId?: string | null;
  excludeIds?: string[];
  cursor?: string | null;
  cursorId?: string | null;
}

interface RawFeedRow {
  id: string;
  title: string;
  description: string | null;
  video_url: string;
  thumbnail_url: string | null;
  duration_seconds: number;
  uploader_id: string | null;
  uploader_display_name?: string | null;
  uploader_avatar_url?: string | null;
  uploader_tips_enabled?: boolean | null;
  uploader_is_verified?: boolean | null;
  is_active: boolean;
  status: string;
  visibility: string;
  comments_enabled?: boolean;
  pinned_comment_id?: string | null;
  hls_master_url?: string | null;
  share_mp4_url?: string | null;
  captions_url?: string | null;
  media_type?: 'video' | 'carousel';
  carousel_images?: unknown[] | null;
  category?: string | null;
  tags?: string[];
  audio_track_id?: string | null;
  audio_title?: string | null;
  view_count: number;
  like_count: number;
  comment_count: number;
  share_count: number;
  created_at: string;
  quality_score?: number;
  trending_score?: number;
  feed_bucket?: string;
  weights_version?: number;
  served_id?: string | null;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_ID_REGEX = /^[a-zA-Z0-9:_-]{8,64}$/;

function sanitizeLimit(raw: unknown): number {
  const num = typeof raw === 'string' ? parseInt(raw, 10) : typeof raw === 'number' ? raw : 10;
  if (!Number.isFinite(num)) return 10;
  return Math.min(30, Math.max(1, Math.trunc(num)));
}

function sanitizeSessionId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return SESSION_ID_REGEX.test(trimmed) ? trimmed : null;
}

function sanitizeExcludeIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const valid: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && UUID_REGEX.test(item.trim())) {
      valid.push(item.trim());
      if (valid.length >= 100) break;
    }
  }
  return valid;
}

function sanitizeMode(raw: unknown): 'for_you' | 'following' {
  return raw === 'following' ? 'following' : 'for_you';
}

function sanitizeCursor(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

function sanitizeUuid(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return UUID_REGEX.test(trimmed) ? trimmed : null;
}

async function parseFeedParams(request: Request): Promise<FeedRequestPayload> {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();

  if (method === 'POST') {
    try {
      const body = (await request.json()) as Record<string, unknown>;
      return {
        mode: sanitizeMode(body.mode ?? url.searchParams.get('mode')),
        limit: sanitizeLimit(body.limit ?? body.p_limit),
        sessionId: sanitizeSessionId(body.sessionId ?? body.p_session_id),
        excludeIds: sanitizeExcludeIds(body.excludeIds ?? body.p_exclude_video_ids),
        cursor: sanitizeCursor(body.cursor ?? body.p_cursor_created_at),
        cursorId: sanitizeUuid(body.cursorId ?? body.p_cursor_id),
      };
    } catch {
      return { mode: 'for_you', limit: 10, sessionId: null, excludeIds: [], cursor: null, cursorId: null };
    }
  }

  const excludeParam = url.searchParams.get('exclude_ids');
  const excludeList = excludeParam ? excludeParam.split(',').filter(Boolean) : [];

  return {
    mode: sanitizeMode(url.searchParams.get('mode')),
    limit: sanitizeLimit(url.searchParams.get('limit')),
    sessionId: sanitizeSessionId(url.searchParams.get('session_id')),
    excludeIds: sanitizeExcludeIds(excludeList),
    cursor: sanitizeCursor(url.searchParams.get('cursor')),
    cursorId: sanitizeUuid(url.searchParams.get('cursor_id')),
  };
}

interface ExtendedMediaFields {
  share_mp4_url: string | null;
  captions_url: string | null;
  media_type: 'video' | 'carousel';
  carousel_images: unknown[] | null;
}

let lastScheduledCheckAt = 0;

function triggerDueScheduledPublishIfNeeded(
  supabaseUrl: string,
  serviceKey: string,
  waitUntil?: (promise: Promise<unknown>) => void
): void {
  const now = Date.now();
  if (now - lastScheduledCheckAt < 60_000) return;
  lastScheduledCheckAt = now;
  const endpoint = new URL('/rest/v1/rpc/publish_due_scheduled_videos', supabaseUrl).toString();
  const promise = fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
    },
    body: '{}',
  }).catch(() => {});

  if (typeof waitUntil === 'function') {
    waitUntil(promise);
  } else {
    void promise;
  }
}

async function hydrateWave3MediaFields(
  rows: RawFeedRow[],
  supabaseUrl: string,
  serviceKey: string
): Promise<{
  mediaMap: Map<string, ExtendedMediaFields>;
  verifiedCreators: Set<string>;
}> {
  const mediaMap = new Map<string, ExtendedMediaFields>();
  const verifiedCreators = new Set<string>();
  const needsMediaHydration = rows.some((r) => typeof r.media_type !== 'string');
  const uploaderIds = [...new Set(rows.map((r) => r.uploader_id).filter((id): id is string => Boolean(id && UUID_REGEX.test(id))))];
  const needsVerifiedHydration = uploaderIds.length > 0 && rows.some((r) => typeof r.uploader_is_verified !== 'boolean');

  if (!needsMediaHydration && !needsVerifiedHydration) {
    return { mediaMap, verifiedCreators };
  }

  const ids = rows.map((r) => r.id).filter((id) => UUID_REGEX.test(id));
  if (ids.length === 0) return { mediaMap, verifiedCreators };

  const headers = {
    Accept: 'application/json',
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
  };

  await Promise.all([
    needsMediaHydration
      ? (async () => {
          try {
            const endpoint = `${new URL('/rest/v1/videos', supabaseUrl).toString()}?select=id,share_mp4_url,captions_url,media_type,carousel_images&id=in.(${ids.join(',')})`;
            const res = await fetch(endpoint, { method: 'GET', headers });
            if (!res.ok) return;
            const list = (await res.json().catch(() => [])) as Array<{
              id?: string;
              share_mp4_url?: string | null;
              captions_url?: string | null;
              media_type?: string | null;
              carousel_images?: unknown[] | null;
            }>;
            for (const item of list) {
              if (typeof item.id === 'string') {
                mediaMap.set(item.id, {
                  share_mp4_url: item.share_mp4_url ?? null,
                  captions_url: item.captions_url ?? null,
                  media_type: item.media_type === 'carousel' ? 'carousel' : 'video',
                  carousel_images: Array.isArray(item.carousel_images) ? item.carousel_images : null,
                });
              }
            }
          } catch {
            // Fail-open if Wave 3/5 migrations are not applied yet
          }
        })()
      : Promise.resolve(),
    needsVerifiedHydration
      ? (async () => {
          try {
            const endpoint = `${new URL('/rest/v1/profiles', supabaseUrl).toString()}?select=id,is_verified&id=in.(${uploaderIds.join(',')})`;
            const res = await fetch(endpoint, { method: 'GET', headers });
            if (!res.ok) return;
            const list = (await res.json().catch(() => [])) as Array<{ id?: string; is_verified?: boolean }>;
            for (const prof of list) {
              if (typeof prof.id === 'string' && prof.is_verified === true) {
                verifiedCreators.add(prof.id);
              }
            }
          } catch {
            // Fail-open if Wave 5 migration is not applied yet
          }
        })()
      : Promise.resolve(),
  ]);

  return { mediaMap, verifiedCreators };
}

function formatFeedRows(
  rows: RawFeedRow[],
  hydrated: {
    mediaMap: Map<string, ExtendedMediaFields>;
    verifiedCreators: Set<string>;
  }
) {
  return rows.map((row) => {
    const {
      uploader_display_name,
      uploader_avatar_url,
      uploader_tips_enabled,
      uploader_is_verified,
      ...rest
    } = row;
    const extra = hydrated.mediaMap.get(row.id);
    const shareMp4Url =
      row.visibility === 'private' ? null : (row.share_mp4_url ?? extra?.share_mp4_url ?? null);
    const captionsUrl = row.captions_url ?? extra?.captions_url ?? null;
    const mediaType = row.media_type ?? extra?.media_type ?? 'video';
    const carouselImages = row.carousel_images ?? extra?.carousel_images ?? null;
    const isVerified =
      typeof uploader_is_verified === 'boolean'
        ? uploader_is_verified
        : Boolean(row.uploader_id && hydrated.verifiedCreators.has(row.uploader_id));

    return {
      ...rest,
      media_type: mediaType,
      ...(carouselImages ? { carousel_images: carouselImages } : {}),
      ...(shareMp4Url ? { share_mp4_url: shareMp4Url } : {}),
      ...(captionsUrl ? { captions_url: captionsUrl } : {}),
      uploader: row.uploader_id
        ? {
            id: row.uploader_id,
            display_name: uploader_display_name ?? null,
            avatar_url: uploader_avatar_url ?? null,
            ...(typeof uploader_tips_enabled === 'boolean' ? { tips_enabled: uploader_tips_enabled } : {}),
            ...(isVerified ? { is_verified: true } : {}),
          }
        : null,
    };
  });
}

async function handleFeedRequest({
  request,
  env,
  waitUntil,
}: {
  request: Request;
  env: Env;
  waitUntil?: (promise: Promise<unknown>) => void;
}): Promise<Response> {
  const supabaseUrl = env.SUPABASE_URL || (env as Record<string, string | undefined>).VITE_SUPABASE_URL;
  const anonKey = env.SUPABASE_ANON_KEY || (env as Record<string, string | undefined>).VITE_SUPABASE_ANON_KEY;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceKey) {
    safeError('feed', 'Feed service misconfigured: missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
    return errorResponse('Feed service unavailable', 503);
  }

  const ip = getClientIp(request);
  const rateLimit = await checkRateLimit(
    `feed:read:${ip}`,
    { maxRequests: 60, windowSeconds: 60 },
    env.RATE_LIMITS
  );
  if (!rateLimit.allowed) {
    return buildRateLimitResponse(rateLimit);
  }

  // 1. Resolve optional signed-in user session from HttpOnly cookies
  const session = anonKey
    ? await resolveSession(request, { SUPABASE_URL: supabaseUrl, SUPABASE_ANON_KEY: anonKey })
    : { user: null, accessToken: null, tier: 'anonymous' as const, newCookies: [] };

  // 2. Check anonymous age-gate cookie — anonymous users MUST NOT receive personalised
  //    ranking before clearing the age gate.
  const ageToken = getAgeTokenFromRequest(request);
  const isAgeVerified = await verifyAgeToken(ageToken, env.AGE_VERIFICATIONS);
  const allowPersonalise = Boolean(session.user) || isAgeVerified;

  const params = await parseFeedParams(request);
  const effectiveSessionId = allowPersonalise ? params.sessionId : null;
  triggerDueScheduledPublishIfNeeded(supabaseUrl, serviceKey, waitUntil);

  try {
    if (params.mode === 'following') {
      if (!session.user) {
        return jsonResponse({ videos: [], personalised: false, requiresAuth: true }, 200, {}, session.newCookies);
      }
      const followingEndpoint = new URL('/rest/v1/rpc/get_following_feed', supabaseUrl).toString();
      const upstream = await fetch(followingEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
        },
        body: JSON.stringify({
          p_limit: params.limit ?? 10,
          p_user_id: session.user.id,
          p_cursor_created_at: params.cursor ?? null,
          p_cursor_id: params.cursorId ?? null,
        }),
      });

      if (!upstream.ok) {
        const errBody = await upstream.text().catch(() => '');
        safeError('feed', 'Upstream get_following_feed RPC failed', {
          status: upstream.status,
          detail: errBody.slice(0, 240),
        });
        return errorResponse('Unable to load following feed', upstream.status >= 500 ? 502 : upstream.status, {}, session.newCookies);
      }

      const rawRows = (await upstream.json()) as RawFeedRow[];
      const rows = Array.isArray(rawRows) ? rawRows : [];
      const mediaExtras = await hydrateWave3MediaFields(rows, supabaseUrl, serviceKey);
      const videos = formatFeedRows(rows, mediaExtras);

      return jsonResponse({ videos, personalised: true, mode: 'following' }, 200, {}, session.newCookies);
    }

    const rpcEndpoint = new URL('/rest/v1/rpc/get_feed', supabaseUrl).toString();
    const upstream = await fetch(rpcEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
      body: JSON.stringify({
        p_limit: params.limit ?? 10,
        p_session_id: effectiveSessionId,
        p_user_id: session.user?.id ?? null,
        p_allow_personalise: allowPersonalise,
        p_exclude_video_ids: params.excludeIds ?? [],
      }),
    });

    if (!upstream.ok) {
      const errBody = await upstream.text().catch(() => '');
      safeError('feed', 'Upstream get_feed RPC failed', {
        status: upstream.status,
        detail: errBody.slice(0, 240),
      });
      return errorResponse('Unable to load feed', upstream.status >= 500 ? 502 : upstream.status, {}, session.newCookies);
    }

    const rawRows = (await upstream.json()) as RawFeedRow[];
    const rows = Array.isArray(rawRows) ? rawRows : [];

    const extraHeaders: Record<string, string> = {};
    if (rows.some((r) => r.weights_version === 0)) {
      safeWarn('feed', 'No active feed_weights row in Postgres; code default (version=0) was used');
      extraHeaders['X-Feed-Weights-Fallback'] = '1';
    }

    const mediaExtras = await hydrateWave3MediaFields(rows, supabaseUrl, serviceKey);
    const videos = formatFeedRows(rows, mediaExtras);

    return jsonResponse({ videos, personalised: allowPersonalise }, 200, extraHeaders, session.newCookies);
  } catch (err) {
    safeError('feed', 'Network failure calling get_feed RPC', err);
    return errorResponse('Unable to load feed', 502, {}, session.newCookies);
  }
}

export const onRequestGet = handleFeedRequest;
export const onRequestPost = handleFeedRequest;
