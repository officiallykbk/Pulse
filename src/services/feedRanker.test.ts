import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  FEED_SESSION_ID_KEY,
  classifyDwellOutcome,
  flushFeedOutcome,
  getFeedSessionId,
  resetFeedSessionId,
} from '@/services/feedRanker';
import {
  resetAgeConfirmedLocallyForTesting,
  setAgeConfirmedLocally,
} from '@/lib/ageConfirmation';
import { ageVerificationService } from '@/services/ageVerification';
import { safeLocalStorage, safeSessionStorage } from '@/lib/safeStorage';
import {
  _resetAgeMemoryStore,
  AGE_COOKIE_NAME,
  generateAgeToken,
  saveAgeVerification,
} from '../../functions/_lib/ageVerification';
import { _resetRateLimitStore } from '../../functions/_lib/rateLimit';
import { onRequestPost as handleFeedOutcome } from '../../functions/api/feed/outcome';

describe('feedRanker session seam & Phase 2 signal classification', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    _resetRateLimitStore();
    _resetAgeMemoryStore();
    vi.spyOn(ageVerificationService, 'declareAdult').mockResolvedValue('verified');
    resetAgeConfirmedLocallyForTesting();
    safeLocalStorage._resetMemoryForTesting();
    safeSessionStorage._resetMemoryForTesting();
    safeLocalStorage.clear();
    safeSessionStorage.clear();
  });

  describe('1. Session ID & Age-Gate Guardrail', () => {
    it('returns null for anonymous users before the age gate clears', () => {
      expect(getFeedSessionId(false)).toBeNull();
      expect(safeLocalStorage.getItem(FEED_SESSION_ID_KEY)).toBeNull();
      expect(safeSessionStorage.getItem(FEED_SESSION_ID_KEY)).toBeNull();
    });

    it('generates and persists a stable session ID once the age gate is confirmed', () => {
      setAgeConfirmedLocally();

      const s1 = getFeedSessionId(false);
      const s2 = getFeedSessionId(false);

      expect(s1).not.toBeNull();
      expect(s1).toBe(s2);
      expect(s1!.length).toBeGreaterThanOrEqual(8);
    });

    it('rotates the session ID when resetFeedSessionId is called after age confirmation', () => {
      setAgeConfirmedLocally();

      const initial = getFeedSessionId(false);
      const rotated = resetFeedSessionId(false);

      expect(initial).not.toBeNull();
      expect(rotated).not.toBeNull();
      expect(rotated).not.toBe(initial);
    });

    it('keeps anonymous reset unpersonalised (null) if age gate has not cleared', () => {
      expect(resetFeedSessionId(false)).toBeNull();
    });

    it('issues a stable session ID for signed-in users immediately', () => {
      const signedInSession = getFeedSessionId(true);
      expect(signedInSession).not.toBeNull();
      expect(getFeedSessionId(true)).toBe(signedInSession);
    });
  });

  describe('2. 3G-Aware Skip & Outcome Classification', () => {
    it('does NOT log a skip when playback is under 1.5s (protects 3G buffering stalls)', () => {
      const stalled = classifyDwellOutcome({
        playedSeconds: 1.2,
        durationSeconds: 20,
      });
      expect(stalled.didSkip).toBe(false);
      expect(stalled.outcome).toBe('none');
    });

    it('logs a skip when swiped away before 40% of duration with at least 1.5s of playback', () => {
      const skipped = classifyDwellOutcome({
        playedSeconds: 2.4,
        durationSeconds: 20, // 12% < 40% and 2.4s >= 1.5s
      });
      expect(skipped.didSkip).toBe(true);
      expect(skipped.outcome).toBe('skip');
    });

    it('does NOT log a skip when viewer watched at least 40% of duration', () => {
      const partialWatch = classifyDwellOutcome({
        playedSeconds: 4.5,
        durationSeconds: 10, // 45% >= 40%
      });
      expect(partialWatch.didSkip).toBe(false);
      expect(partialWatch.outcome).toBe('none');
    });

    it('records completion and preserves didComplete even when upgraded to send/save/like', () => {
      const completedAndShared = classifyDwellOutcome({
        playedSeconds: 9.0,
        durationSeconds: 9.0,
        didLike: true,
        didSend: true,
      });
      expect(completedAndShared.outcome).toBe('send');
      expect(completedAndShared.didComplete).toBe(true);
      expect(completedAndShared.didLike).toBe(true);
      expect(completedAndShared.didSend).toBe(true);
      expect(completedAndShared.didSkip).toBe(false);
    });
  });

  describe('3. Edge Outcome Write-Back (/api/feed/outcome)', () => {
    const env = {
      SUPABASE_URL: 'https://pulse-test.supabase.co',
      SUPABASE_ANON_KEY: 'test-anon-key',
      SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
    };

    it('rejects cross-origin outcome requests with 403', async () => {
      const req = new Request('https://pulse.app/api/feed/outcome', {
        method: 'POST',
        headers: {
          Origin: 'https://evil.example',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          servedId: '123e4567-e89b-42d3-a456-426614174000',
          outcome: 'skip',
        }),
      });

      const res = await handleFeedOutcome({ request: req, env });
      expect(res.status).toBe(403);
    });

    it('forwards skip + firstFrameMs + watchedMs to record_feed_outcome and strips unverified guest sessionId', async () => {
      let capturedRpc: Record<string, unknown> | null = null;
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
        if (String(url).includes('/rest/v1/rpc/record_feed_outcome')) {
          capturedRpc = JSON.parse(String(init?.body)) as Record<string, unknown>;
          return new Response(JSON.stringify(true), { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      });

      // 1. Unverified guest: sessionId stripped to null
      const unverifiedReq = new Request('https://pulse.app/api/feed/outcome', {
        method: 'POST',
        headers: {
          Origin: 'https://pulse.app',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          servedId: '123e4567-e89b-42d3-a456-426614174000',
          sessionId: 'unverified-session-id',
          outcome: 'skip',
          firstFrameMs: 340,
          watchedMs: 2100,
          didSkip: true,
        }),
      });

      const res1 = await handleFeedOutcome({ request: unverifiedReq, env });
      expect(res1.status).toBe(204);
      expect(capturedRpc).toMatchObject({
        p_served_id: '123e4567-e89b-42d3-a456-426614174000',
        p_session_id: null,
        p_outcome: 'skip',
        p_first_frame_ms: 340,
        p_watched_ms: 2100,
        p_did_skip: true,
      });

      // 2. Age-verified guest: sessionId preserved
      const ageToken = generateAgeToken();
      await saveAgeVerification(ageToken);

      const verifiedReq = new Request('https://pulse.app/api/feed/outcome', {
        method: 'POST',
        headers: {
          Origin: 'https://pulse.app',
          Cookie: `${AGE_COOKIE_NAME}=${ageToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          servedId: '123e4567-e89b-42d3-a456-426614174001',
          sessionId: 'verified-session-8888',
          outcome: 'complete',
          firstFrameMs: 110,
          watchedMs: 9000,
          didComplete: true,
        }),
      });

      const res2 = await handleFeedOutcome({ request: verifiedReq, env });
      expect(res2.status).toBe(204);
      expect(capturedRpc).toMatchObject({
        p_served_id: '123e4567-e89b-42d3-a456-426614174001',
        p_session_id: 'verified-session-8888',
        p_outcome: 'complete',
        p_first_frame_ms: 110,
        p_watched_ms: 9000,
        p_did_complete: true,
      });
    });

    it('flushes outcome client-side with keepalive without throwing on network failure', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('3G drop'));

      await expect(
        flushFeedOutcome({
          servedId: '123e4567-e89b-42d3-a456-426614174000',
          sessionId: 'sess-12345678',
          outcome: 'skip',
          firstFrameMs: 480,
          watchedMs: 1800,
          didComplete: false,
          didSkip: true,
          didLike: false,
          didSave: false,
          didSend: false,
        }),
      ).resolves.toBeUndefined();

      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/feed/outcome'),
        expect.objectContaining({
          method: 'POST',
          keepalive: true,
        }),
      );
    });
  });
});
