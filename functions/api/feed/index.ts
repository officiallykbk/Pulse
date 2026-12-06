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
  limit?: number;
  sessionId?: string | null;
  excludeIds?: string[];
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
  is_active: boolean;
  status: string;
  visibility: string;
  comments_enabled?: boolean;
  pinned_comment_id?: string | null;
  hls_master_url?: string | null;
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

async function parseFeedParams(request: Request): Promise<FeedRequestPayload> {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();

  if (method === 'POST') {
    try {
      const body = (await request.json()) as Record<string, unknown>;
      return {
        limit: sanitizeLimit(body.limit ?? body.p_limit),
        sessionId: sanitizeSessionId(body.sessionId ?? body.p_session_id),
        excludeIds: sanitizeExcludeIds(body.excludeIds ?? body.p_exclude_video_ids),
      };
    } catch {
      return { limit: 10, sessionId: null, excludeIds: [] };
    }
  }

  const excludeParam = url.searchParams.get('exclude_ids');
  const excludeList = excludeParam ? excludeParam.split(',').filter(Boolean) : [];

  return {
    limit: sanitizeLimit(url.searchParams.get('limit')),
    sessionId: sanitizeSessionId(url.searchParams.get('session_id')),
    excludeIds: sanitizeExcludeIds(excludeList),
  };
}

async function handleFeedRequest({
  request,
  env,
}: {
  request: Request;
  env: Env;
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

  try {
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

    const videos = rows.map((row) => {
      const {
        uploader_display_name,
        uploader_avatar_url,
        uploader_tips_enabled,
        ...rest
      } = row;
      return {
        ...rest,
        uploader: row.uploader_id
          ? {
              id: row.uploader_id,
              display_name: uploader_display_name ?? null,
              avatar_url: uploader_avatar_url ?? null,
              ...(typeof uploader_tips_enabled === 'boolean' ? { tips_enabled: uploader_tips_enabled } : {}),
            }
          : null,
      };
    });

    return jsonResponse({ videos, personalised: allowPersonalise }, 200, extraHeaders, session.newCookies);
  } catch (err) {
    safeError('feed', 'Network failure calling get_feed RPC', err);
    return errorResponse('Unable to load feed', 502, {}, session.newCookies);
  }
}

export const onRequestGet = handleFeedRequest;
export const onRequestPost = handleFeedRequest;
