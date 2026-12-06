import { isSecureContext, buildClearAuthCookieHeaders } from '../../_lib/cookies';
import { verifyCsrf } from '../../_lib/csrf';
import { jsonResponse, errorResponse } from '../../_lib/http';
import { resolveSession } from '../../_lib/session';
import { checkRateLimit, getClientIp, buildRateLimitResponse } from '../../_lib/rateLimit';
import { safeLog, safeError } from '../../_lib/logger';
import type { KVNamespaceLike } from '../../_lib/ageVerification';

interface Env {
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  RATE_LIMITS?: KVNamespaceLike;
}

/**
 * POST /api/auth/delete-account
 *
 * Permanently deletes the authenticated user's Supabase Auth identity (`auth.users`)
 * via `service_role` after verifying HttpOnly session cookies and CSRF protection,
 * then clears all authentication cookies.
 */
export async function onRequestPost({
  request,
  env,
}: {
  request: Request;
  env: Env;
}): Promise<Response> {
  const supabaseUrl = env.SUPABASE_URL;
  const anonKey = env.SUPABASE_ANON_KEY;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !anonKey || !serviceKey) {
    return errorResponse('Account deletion service unavailable', 503);
  }

  const session = await resolveSession(request, env);
  if (!session.user || !session.accessToken) {
    return errorResponse('Authentication required to delete account', 401);
  }

  const csrfCheck = verifyCsrf(request);
  if (!csrfCheck.valid) {
    return errorResponse(csrfCheck.reason || 'Invalid CSRF token', 403);
  }

  const ip = getClientIp(request);
  const rateLimit = await checkRateLimit(
    `auth:delete:${session.user.id || ip}`,
    { maxRequests: 5, windowSeconds: 300 },
    env.RATE_LIMITS
  );
  if (!rateLimit.allowed) {
    return buildRateLimitResponse(rateLimit);
  }

  try {
    const adminUserUrl = new URL(`/auth/v1/admin/users/${encodeURIComponent(session.user.id)}`, supabaseUrl);
    const deleteRes = await fetch(adminUserUrl.toString(), {
      method: 'DELETE',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
    });

    if (!deleteRes.ok && deleteRes.status !== 404) {
      safeError('auth:delete-account', `Upstream auth user deletion failed for ${session.user.id}`, {
        status: deleteRes.status,
      });
      return errorResponse('Could not permanently delete account identity', 502);
    }

    safeLog('auth:delete-account', `Deleted auth.users identity for ${session.user.id}`);
    const clearHeaders = buildClearAuthCookieHeaders(isSecureContext(request));
    return jsonResponse({ success: true }, 200, {}, clearHeaders);
  } catch (err) {
    safeError('auth:delete-account', 'Unexpected error deleting auth user', err);
    return errorResponse('Failed to delete account. Please try again.', 502);
  }
}
