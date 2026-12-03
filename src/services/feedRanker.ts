import { isAgeConfirmedLocally } from '@/lib/ageConfirmation';
import { safeLocalStorage, safeSessionStorage } from '@/lib/safeStorage';

export const FEED_SESSION_ID_KEY = 'pulse:feed-session-id:v1';

export type FeedSignalType = 'fast_skip' | 'complete' | 'like' | 'save' | 'send';
export type FeedOutcome = 'none' | 'skip' | 'complete' | 'like' | 'save' | 'send';

export interface DwellSignalInput {
  playedSeconds: number;
  durationSeconds: number;
  didComplete?: boolean;
  didLike?: boolean;
  didSave?: boolean;
  didSend?: boolean;
}

export interface ClassifiedDwellOutcome {
  outcome: FeedOutcome;
  didComplete: boolean;
  didSkip: boolean;
  didLike: boolean;
  didSave: boolean;
  didSend: boolean;
}

export interface FeedOutcomePayload extends ClassifiedDwellOutcome {
  servedId: string;
  sessionId: string | null;
  firstFrameMs: number | null;
  watchedMs: number;
}

/** Minimum actual media playback seconds required before a fast swipe counts as a content skip (protects 3G stalls). */
export const MIN_SKIP_PLAYBACK_SECONDS = 1.5;

/** Maximum fraction of video duration before which swiping away counts as a skip. */
export const MAX_SKIP_COMPLETION_RATIO = 0.4;

function generateOpaqueSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `ps-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Retrieves or creates the opaque pseudonymous feed session identifier.
 *
 * Privacy & Age-Gate Guardrail:
 * Anonymous viewers NEVER receive a personalisation session ID before clearing
 * the 18+ age gate. Returns `null` when anonymous and unconfirmed.
 */
export function getFeedSessionId(isAuthenticated = false): string | null {
  if (!isAuthenticated && !isAgeConfirmedLocally()) {
    return null;
  }

  const existing =
    safeLocalStorage.getItem(FEED_SESSION_ID_KEY) ??
    safeSessionStorage.getItem(FEED_SESSION_ID_KEY);

  if (existing && /^[a-zA-Z0-9:_-]{8,64}$/.test(existing)) {
    return existing;
  }

  const generated = generateOpaqueSessionId();
  safeLocalStorage.setItem(FEED_SESSION_ID_KEY, generated);
  safeSessionStorage.setItem(FEED_SESSION_ID_KEY, generated);
  return generated;
}

/**
 * Rotates or clears the feed session identifier (e.g., when a user clears watch history).
 */
export function resetFeedSessionId(isAuthenticated = false): string | null {
  safeLocalStorage.removeItem(FEED_SESSION_ID_KEY);
  safeSessionStorage.removeItem(FEED_SESSION_ID_KEY);
  return getFeedSessionId(isAuthenticated);
}

/**
 * Classifies the outcome of a single feed card impression when the swiper leaves:
 * - Skip: swiped away before 40% of duration WITH at least 1.5s of actual playback,
 *   ensuring a 3G buffering stall (<1.5s played) is never penalised as rejection.
 * - Precedence: send > save > like > complete > skip > none.
 */
export function classifyDwellOutcome(input: DwellSignalInput): ClassifiedDwellOutcome {
  const played = Math.max(0, Number.isFinite(input.playedSeconds) ? input.playedSeconds : 0);
  const duration = Math.max(0, Number.isFinite(input.durationSeconds) ? input.durationSeconds : 0);

  const didComplete =
    Boolean(input.didComplete) || (duration > 0 && played >= duration * 0.95);
  const didLike = Boolean(input.didLike);
  const didSave = Boolean(input.didSave);
  const didSend = Boolean(input.didSend);

  const didSkip =
    !didComplete &&
    !didLike &&
    !didSave &&
    !didSend &&
    duration > 0 &&
    played >= MIN_SKIP_PLAYBACK_SECONDS &&
    played / duration < MAX_SKIP_COMPLETION_RATIO;

  let outcome: FeedOutcome = 'none';
  if (didSend) outcome = 'send';
  else if (didSave) outcome = 'save';
  else if (didLike) outcome = 'like';
  else if (didComplete) outcome = 'complete';
  else if (didSkip) outcome = 'skip';

  return {
    outcome,
    didComplete,
    didSkip,
    didLike,
    didSave,
    didSend,
  };
}

function getOutcomeEndpointUrl(): string | null {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/api/feed/outcome`;
  }
  return null;
}

/**
 * Writes the impression outcome back to `/api/feed/outcome` when the swiper leaves
 * an item. Fire-and-forget with `keepalive: true`; never blocks UI or throws on 3G drop.
 */
export async function flushFeedOutcome(payload: FeedOutcomePayload): Promise<void> {
  if (!payload.servedId) return;
  const endpoint = getOutcomeEndpointUrl();
  if (!endpoint || typeof fetch !== 'function') return;

  try {
    await fetch(endpoint, {
      method: 'POST',
      credentials: 'same-origin',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-blocking telemetry: dropped 3G connections must never interrupt swiping
  }
}
