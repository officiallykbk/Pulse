/**
 * POST /api/reports/submit
 *
 * Unified Trust & Safety intake for guests and signed-in users. The endpoint
 * accepts the typed report shape and keeps compatibility with the legacy
 * videoId/reportedUserId/commentId payload during migration.
 */

import { jsonResponse, errorResponse } from '../../_lib/http';
import { resolveSession } from '../../_lib/session';
import { verifyOrigin } from '../../_lib/csrf';
import { checkRateLimit, getClientIp, buildRateLimitResponse } from '../../_lib/rateLimit';
import { safeError, safeLog } from '../../_lib/logger';
import type { KVNamespaceLike } from '../../_lib/ageVerification';
import {
  normalizeSafetyCategory,
  safetyPriority,
  type SafetyFlags,
  type SafetyReportInput,
  type SafetyReportSource,
  type SafetyReportTarget,
  type SafetyTargetType,
} from '../../../shared/safety';

interface Env {
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  RATE_LIMIT_SECRET?: string;
  RATE_LIMITS?: KVNamespaceLike;
}

interface LegacyReportRequestBody {
  videoId?: string | null;
  reportedUserId?: string | null;
  commentId?: string | null;
  reason?: string;
  details?: string | null;
  target?: SafetyReportTarget;
  category?: string;
  source?: SafetyReportSource;
  flags?: SafetyFlags;
  playbackStartSeconds?: number | null;
  playbackEndSeconds?: number | null;
  requestId?: string;
}

interface InsertedReport {
  id: string;
  public_reference?: string | null;
  case_id?: string | null;
}

const TARGET_TYPES = new Set<SafetyTargetType>(['video', 'comment', 'profile', 'ad']);
const SOURCES = new Set<SafetyReportSource>([
  'video_options',
  'comment_menu',
  'profile_menu',
  'ad_menu',
  'support',
  'external_form',
]);

function validIdentifier(value: unknown): value is string {
  return typeof value === 'string'
    && value.trim().length > 0
    && value.trim().length <= 160
    && /^[a-zA-Z0-9:_-]+$/.test(value.trim());
}

function legacyTarget(body: LegacyReportRequestBody): SafetyReportTarget | null {
  if (validIdentifier(body.commentId)) {
    return {
      type: 'comment',
      id: body.commentId.trim(),
      ownerId: validIdentifier(body.reportedUserId) ? body.reportedUserId.trim() : null,
      parentId: validIdentifier(body.videoId) ? body.videoId.trim() : null,
    };
  }
  if (validIdentifier(body.videoId)) {
    return {
      type: 'video',
      id: body.videoId.trim(),
      ownerId: validIdentifier(body.reportedUserId) ? body.reportedUserId.trim() : null,
    };
  }
  if (validIdentifier(body.reportedUserId)) {
    return { type: 'profile', id: body.reportedUserId.trim() };
  }
  return null;
}

function normalizeTarget(body: LegacyReportRequestBody): SafetyReportTarget | null {
  const target = body.target ?? legacyTarget(body);
  if (!target || !TARGET_TYPES.has(target.type) || !validIdentifier(target.id)) return null;
  if (target.ownerId != null && !validIdentifier(target.ownerId)) return null;
  if (target.parentId != null && !validIdentifier(target.parentId)) return null;
  return {
    type: target.type,
    id: target.id.trim(),
    ownerId: target.ownerId?.trim() || null,
    parentId: target.parentId?.trim() || null,
  };
}

function legacySource(target: SafetyReportTarget): SafetyReportSource {
  if (target.type === 'comment') return 'comment_menu';
  if (target.type === 'profile') return 'profile_menu';
  if (target.type === 'ad') return 'ad_menu';
  return 'video_options';
}

function numericTimestamp(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value * 100) / 100
    : null;
}

async function pseudonymousNetworkKey(ip: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const digest = await crypto.subtle.sign('HMAC', key, encoder.encode(ip));
  return Array.from(new Uint8Array(digest).slice(0, 16))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function generateReference(): string {
  return `PS-${crypto.randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
}

function generateRequestId(): string {
  return crypto.randomUUID();
}

async function findExistingRequest(
  supabaseUrl: string,
  key: string,
  requestId: string
): Promise<InsertedReport | null> {
  const endpoint = new URL('/rest/v1/reports', supabaseUrl);
  endpoint.searchParams.set('request_id', `eq.${requestId}`);
  endpoint.searchParams.set('select', 'id,public_reference,case_id');
  endpoint.searchParams.set('limit', '1');
  const response = await fetch(endpoint.toString(), {
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
    },
  });
  if (!response.ok) return null;
  const rows = (await response.json()) as InsertedReport[];
  return rows[0] ?? null;
}

export async function onRequestPost({
  request,
  env,
}: {
  request: Request;
  env: Env;
}): Promise<Response> {
  const supabaseUrl = env.SUPABASE_URL;
  const anonKey = env.SUPABASE_ANON_KEY;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || anonKey;

  if (!supabaseUrl || !anonKey || !serviceKey) {
    return errorResponse('Reporting service temporarily unavailable', 503);
  }

  if (!verifyOrigin(request)) {
    return errorResponse('Invalid request origin', 403);
  }

  let body: LegacyReportRequestBody;
  try {
    body = (await request.json()) as LegacyReportRequestBody;
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  const target = normalizeTarget(body);
  if (!target) {
    return errorResponse('A valid report target is required', 400);
  }

  const rawCategory = body.category || body.reason || '';
  if (!rawCategory.trim()) {
    return errorResponse('A report reason is required', 400);
  }
  const category = normalizeSafetyCategory(rawCategory);
  const source = body.source && SOURCES.has(body.source) ? body.source : legacySource(target);
  const details = typeof body.details === 'string' ? body.details.trim().slice(0, 4000) || null : null;
  const flags: SafetyFlags = {
    involvesReporter: body.flags?.involvesReporter === true,
    childMayBeInvolved: body.flags?.childMayBeInvolved === true,
    immediateRisk: body.flags?.immediateRisk === true,
    privateInformationExposed: body.flags?.privateInformationExposed === true,
  };
  const requestId = validIdentifier(body.requestId) ? body.requestId.trim() : generateRequestId();

  const session = await resolveSession(request, env);
  const isAuthenticated = Boolean(session.user && session.accessToken);
  const reporterId = isAuthenticated ? session.user!.id : null;
  const isAnonymous = !isAuthenticated;

  const existing = await findExistingRequest(supabaseUrl, serviceKey, requestId);
  if (existing) {
    return jsonResponse({
      success: true,
      reportId: existing.id,
      reference: existing.public_reference,
      message: 'Report already received. Your original reference is unchanged.',
    }, 200);
  }

  const urgent = category === 'child_safety'
    || category === 'non_consensual_content'
    || flags.immediateRisk
    || flags.childMayBeInvolved;

  const rateLimitIdentity = isAuthenticated
    ? `user:${reporterId}`
    : `network:${await pseudonymousNetworkKey(
      getClientIp(request),
      env.RATE_LIMIT_SECRET || env.SUPABASE_SERVICE_ROLE_KEY || anonKey
    )}`;

  const rateLimit = await checkRateLimit(
    `reports:submit:${rateLimitIdentity}`,
    { maxRequests: urgent ? 10 : (isAuthenticated ? 20 : 5), windowSeconds: 600 },
    env.RATE_LIMITS
  );
  if (!rateLimit.allowed) {
    safeLog('reports:submit', 'Rate limit exceeded for pseudonymous reporter key');
    return buildRateLimitResponse(rateLimit);
  }

  const reportRow = {
    video_id: target.type === 'video' ? target.id : target.parentId || null,
    comment_id: target.type === 'comment' ? target.id : null,
    reported_user_id: target.type === 'profile' ? target.id : target.ownerId || null,
    reporter_id: reporterId,
    is_anonymous: isAnonymous,
    reason: category,
    category_code: category,
    details,
    status: 'open',
    public_reference: generateReference(),
    target_type: target.type,
    target_id: target.id,
    source,
    safety_flags: flags,
    playback_start_seconds: numericTimestamp(body.playbackStartSeconds),
    playback_end_seconds: numericTimestamp(body.playbackEndSeconds),
    request_id: requestId,
    priority: safetyPriority(category, flags),
    policy_version: '2026-11-21',
  };

  try {
    const reportEndpoint = new URL('/rest/v1/reports', supabaseUrl);
    const response = await fetch(reportEndpoint.toString(), {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
      body: JSON.stringify([reportRow]),
    });

    if (!response.ok) {
      if (response.status === 409) {
        const duplicate = await findExistingRequest(supabaseUrl, serviceKey, requestId);
        if (duplicate) {
          return jsonResponse({
            success: true,
            reportId: duplicate.id,
            reference: duplicate.public_reference,
            message: 'Report already received. Your original reference is unchanged.',
          }, 200);
        }
      }
      safeError('reports:submit', 'Supabase rejected report insertion', {
        status: response.status,
      });
      return errorResponse('Failed to record report. Please try again.', response.status || 500);
    }

    const rows = (await response.json()) as InsertedReport[];
    const inserted = rows[0];
    const reportId = inserted?.id || crypto.randomUUID();
    const reference = inserted?.public_reference || reportRow.public_reference;

    safeLog('reports:submit', `Safety report recorded: ${reference}`);
    return jsonResponse({
      success: true,
      reportId,
      reference,
      message: 'Report received. The reported account will not be told who submitted it.',
    }, 201);
  } catch (error) {
    safeError('reports:submit', 'Unexpected error submitting report', error);
    return errorResponse('Internal error processing report', 500);
  }
}

export type { SafetyReportInput };
