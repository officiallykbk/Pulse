/**
 * Shared Trust & Safety reporting module.
 *
 * Every reportable surface submits a typed target through the same-origin
 * endpoint. Production reporting deliberately has no direct database fallback:
 * validation, idempotency, prioritization, and case aggregation must remain
 * consistent for guests and signed-in users.
 */

import { trackFunnelEvent } from '@/lib/funnelTelemetry';
import { APP_IDENTITY } from '@/config/appIdentity';
import {
  normalizeSafetyCategory,
  type SafetyReportInput,
  type SafetyReportReceipt,
} from '@/types/safety';

export interface LegacyReportPayload {
  videoId?: string | null;
  reportedUserId?: string | null;
  commentId?: string | null;
  reason: string;
  details?: string | null;
}

export type ReportPayload = SafetyReportInput | LegacyReportPayload;
export type ReportResult = SafetyReportReceipt;

export interface LocalSafetyReceipt {
  reference: string;
  targetType: SafetyReportInput['target']['type'];
  category: SafetyReportInput['category'];
  submittedAt: string;
}

export function getLocalSafetyReceipts(): LocalSafetyReceipt[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(APP_IDENTITY.storageKeys.safetyReceipts) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is LocalSafetyReceipt => Boolean(
      item
      && typeof item.reference === 'string'
      && typeof item.targetType === 'string'
      && typeof item.category === 'string'
      && typeof item.submittedAt === 'string'
    )).slice(0, 20);
  } catch {
    return [];
  }
}

function rememberReceipt(input: SafetyReportInput, reference?: string): void {
  if (!reference || typeof localStorage === 'undefined') return;
  try {
    const receipts = getLocalSafetyReceipts().filter((item) => item.reference !== reference);
    receipts.unshift({
      reference,
      targetType: input.target.type,
      category: input.category,
      submittedAt: new Date().toISOString(),
    });
    localStorage.setItem(APP_IDENTITY.storageKeys.safetyReceipts, JSON.stringify(receipts.slice(0, 20)));
  } catch {
    // Reporting succeeded even when local receipt persistence is unavailable.
  }
}

function createRequestId(): string {
  return globalThis.crypto?.randomUUID?.()
    ?? `report-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function isTypedPayload(payload: ReportPayload): payload is SafetyReportInput {
  return 'target' in payload && Boolean(payload.target?.type && payload.target?.id);
}

function normalizePayload(payload: ReportPayload): SafetyReportInput {
  if (isTypedPayload(payload)) {
    return {
      ...payload,
      category: normalizeSafetyCategory(payload.category),
      requestId: payload.requestId || createRequestId(),
    };
  }

  const category = normalizeSafetyCategory(payload.reason);
  if (payload.commentId) {
    return {
      target: {
        type: 'comment',
        id: payload.commentId,
        ownerId: payload.reportedUserId,
        parentId: payload.videoId,
      },
      category,
      source: 'comment_menu',
      details: payload.details,
      requestId: createRequestId(),
    };
  }
  if (payload.videoId) {
    return {
      target: { type: 'video', id: payload.videoId, ownerId: payload.reportedUserId },
      category,
      source: 'video_options',
      details: payload.details,
      requestId: createRequestId(),
    };
  }
  if (payload.reportedUserId) {
    return {
      target: { type: 'profile', id: payload.reportedUserId },
      category,
      source: 'profile_menu',
      details: payload.details,
      requestId: createRequestId(),
    };
  }

  throw new Error('A report target is required.');
}

export async function submitReport(payload: ReportPayload): Promise<ReportResult> {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://pulse.app';
  let input: SafetyReportInput;

  try {
    input = normalizePayload(payload);
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'A report target is required.',
    };
  }

  try {
    const res = await fetch('/api/reports/submit', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
      },
      body: JSON.stringify(input),
    });

    const data = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      reportId?: string;
      reference?: string;
      message?: string;
      error?: string;
    };

    if (!res.ok) {
      return {
        success: false,
        error: data.error || (res.status === 429
          ? 'Too many reports submitted. Please try again later.'
          : 'Could not send that report. Please try again.'),
      };
    }

    trackFunnelEvent('report_submitted', {
      target: input.target.type,
      category: input.category,
    });

    rememberReceipt(input, data.reference || data.reportId);

    return {
      success: true,
      reportId: data.reportId,
      reference: data.reference,
      message: data.message || 'Report received. We will review it against our safety rules.',
    };
  } catch {
    return {
      success: false,
      error: "Eish, that didn't go through. Check your connection and try again.",
    };
  }
}

export const safetyReporting = {
  submit: submitReport,
};
