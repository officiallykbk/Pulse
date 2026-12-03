/**
 * POST /api/feed/outcome
 *
 * Writes swipe-leave outcome telemetry back to PostgreSQL `public.record_feed_outcome`
 * for a previously served `feed_served` impression.
 *
 * Characteristics:
 * - Same-origin verified (`verifyOrigin`)
 * - Rate-limited (120 swipe outcomes per 60s per IP)
 * - Enforces anonymous age-gate check before forwarding session_id
 * - Zero PII logged or stored; returns compact 204 No Content for 3G efficiency
 */

import { SECURITY_HEADERS, errorResponse } from '../../_lib/http';
import { verifyOrigin } from '../../_lib/csrf';
import { resolveSession } from '../../_lib/session';
import {
  getAgeTokenFromRequest,
  verifyAgeToken,
  type KVNamespaceLike,
} from '../../_lib/ageVerification';
import { checkRateLimit, getClientIp, buildRateLimitResponse } from '../../_lib/rateLimit';
import { safeError } from '../../_lib/logger';

interface Env {
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  AGE_VERIFICATIONS?: KVNamespaceLike;
  RATE_LIMITS?: KVNamespaceLike;
}

const VALID_OUTCOMES = new Set(['none', 'skip', 'complete', 'like', 'save', 'send']);
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_ID_REGEX = /^[a-zA-Z0-9:_-]{8,64}$/;

function clampNullableInt(val: unknown, max: number): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return null;
  return Math.min(max, Math.round(val));
}

export async function onRequestPost({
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
    return errorResponse('Outcome service unavailable', 503);
  }

  if (!verifyOrigin(request)) {
    return errorResponse('Invalid request origin', 403);
  }

  const ip = getClientIp(request);
  const rateLimit = await checkRateLimit(
    `feed:outcome:${ip}`,
    { maxRequests: 120, windowSeconds: 60 },
    env.RATE_LIMITS,
  );
  if (!rateLimit.allowed) {
    return buildRateLimitResponse(rateLimit);
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return errorResponse('Invalid JSON payload', 400);
  }

  const servedId = typeof body.servedId === 'string' ? body.servedId.trim() : '';
  if (!UUID_REGEX.test(servedId)) {
    return errorResponse('Invalid servedId', 400);
  }

  const rawOutcome = typeof body.outcome === 'string' ? body.outcome.trim() : 'none';
  if (!VALID_OUTCOMES.has(rawOutcome)) {
    return errorResponse('Invalid outcome value', 400);
  }

  const session = anonKey
    ? await resolveSession(request, { SUPABASE_URL: supabaseUrl, SUPABASE_ANON_KEY: anonKey })
    : { user: null, accessToken: null, tier: 'anonymous' as const, newCookies: [] };

  const ageToken = getAgeTokenFromRequest(request);
  const isAgeVerified = await verifyAgeToken(ageToken, env.AGE_VERIFICATIONS);
  const allowPersonalise = Boolean(session.user) || isAgeVerified;

  const rawSessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  const effectiveSessionId =
    allowPersonalise && SESSION_ID_REGEX.test(rawSessionId) ? rawSessionId : null;

  const firstFrameMs = clampNullableInt(body.firstFrameMs, 120_000);
  const watchedMs = clampNullableInt(body.watchedMs, 600_000);

  try {
    const endpoint = new URL('/rest/v1/rpc/record_feed_outcome', supabaseUrl).toString();
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
      body: JSON.stringify({
        p_served_id: servedId,
        p_session_id: effectiveSessionId,
        p_user_id: session.user?.id ?? null,
        p_outcome: rawOutcome,
        p_first_frame_ms: firstFrameMs,
        p_watched_ms: watchedMs,
        p_did_complete: body.didComplete === true || rawOutcome === 'complete',
        p_did_skip: body.didSkip === true || rawOutcome === 'skip',
        p_did_like: body.didLike === true || rawOutcome === 'like',
        p_did_save: body.didSave === true || rawOutcome === 'save',
        p_did_send: body.didSend === true || rawOutcome === 'send',
      }),
    });

    if (!upstream.ok) {
      safeError('feed:outcome', 'Upstream record_feed_outcome RPC failed', {
        status: upstream.status,
      });
      return errorResponse('Failed to record outcome', 502, {}, session.newCookies);
    }

    const headers = new Headers({
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      ...SECURITY_HEADERS,
    });
    for (const cookie of session.newCookies) {
      headers.append('Set-Cookie', cookie);
    }

    return new Response(null, { status: 204, headers });
  } catch (err) {
    safeError('feed:outcome', 'Error calling record_feed_outcome RPC', err);
    return errorResponse('Failed to record outcome', 502, {}, session.newCookies);
  }
}
