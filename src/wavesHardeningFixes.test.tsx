import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CarouselPlayer } from '@/components/player/CarouselPlayer';
import { CreatorStudioScreen } from '@/components/CreatorStudioScreen';
import { VideoFeed } from '@/components/VideoFeed';
import { setIsMuted } from '@/hooks/useSoundState';
import {
  deleteUploadDraft,
  listUploadDrafts,
  saveUploadDraft,
} from '@/services/uploadDraftsService';
import { validateImageFile, validateVideoFile } from '@/services/videoUpload';
import * as creatorStudioService from '@/services/creatorStudioService';
import { supabase } from '@/services/supabase';
import { onRequestPost as signUploadPost } from '../functions/api/uploads/sign';
import { onRequestGet as watchGet } from '../functions/watch/[videoId]';
import { makeVideo } from '@/test/helpers';

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: () => ({
    scrollToIndex: vi.fn(),
    measure: vi.fn(),
    getTotalSize: () => 2000,
    getVirtualItems: () => [],
  }),
}));

describe('Waves 1–5 Security & Bugfix Hardening Regression Suite', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
    localStorage.clear();
    setIsMuted(true);
  });

  describe('SQL Hardening Migration (20261207000005)', () => {
    const sql = readFileSync(
      resolve(
        process.cwd(),
        'supabase/migrations/20261207000005_waves_security_and_sql_hardening.sql'
      ),
      'utf8'
    );

    it('converts enforce_profile_privileged_fields & enforce_video_upload_defaults to SECURITY INVOKER', () => {
      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.is_current_user_admin()');
      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.is_current_user_moderator()');
      expect(sql).toMatch(/enforce_profile_privileged_fields\(\)[\s\S]*?SECURITY INVOKER/);
      expect(sql).toMatch(/enforce_video_upload_defaults\(\)[\s\S]*?SECURITY INVOKER/);
    });

    it('closes triage infinite loop, payout race constraint, follow cleanup on block, and currency split', () => {
      expect(sql).toContain('ADD COLUMN IF NOT EXISTS triaged_at timestamptz');
      expect(sql).toContain('request.jwt.claim.role');
      expect(sql).toContain('idx_creator_payout_requests_one_active');
      expect(sql).toContain("'tips_net_usd_cents'");
      expect(sql).toContain('CREATE TRIGGER trg_user_blocks_cleanup_follows');
      expect(sql).toContain('p_cursor_id uuid DEFAULT NULL');
    });
  });

  describe('Edge & Pages Security Fixes', () => {
    const env = {
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_ANON_KEY: 'anon-key',
      SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    };
    const authHeaders = {
      'Content-Type': 'application/json',
      Origin: 'https://pulse.video',
      Cookie: '__Host-pulse_access=valid-jwt; __Host-pulse_csrf=csrf123',
      'x-csrf-token': 'csrf123',
    };

    it('rejects extension spoofing (.html with video/mp4 MIME) in /api/uploads/sign', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
        const str = String(url);
        if (str.includes('/auth/v1/user')) {
          return new Response(JSON.stringify({ id: 'creator-1', email: 'c@pulse.video' }), { status: 200 });
        }
        if (str.includes('/rest/v1/profiles')) {
          return new Response(JSON.stringify([{ is_banned: false }]), { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      });

      const res = await signUploadPost({
        request: new Request('https://pulse.video/api/uploads/sign', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            fileName: 'payload.html',
            fileSize: 2048,
            mimeType: 'video/mp4',
            prefix: 'raw',
          }),
        }),
        env,
      });

      expect(res.status).toBe(400);
    });

    it('returns 502 instead of HTTP 200 unsigned fallback when storage signing fails', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
        const str = String(url);
        if (str.includes('/auth/v1/user')) {
          return new Response(JSON.stringify({ id: 'creator-1', email: 'c@pulse.video' }), { status: 200 });
        }
        if (str.includes('/rest/v1/profiles')) {
          return new Response(JSON.stringify([{ is_banned: false }]), { status: 200 });
        }
        if (str.includes('/storage/v1/object/upload/sign/')) {
          return new Response('Storage error', { status: 500 });
        }
        return new Response('Not found', { status: 404 });
      });

      const res = await signUploadPost({
        request: new Request('https://pulse.video/api/uploads/sign', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            fileName: 'reel.mp4',
            fileSize: 4096,
            mimeType: 'video/mp4',
            prefix: 'raw',
          }),
        }),
        env,
      });

      expect(res.status).toBe(502);
    });

    it('forwards cursor_id to get_following_feed and registers waitUntil for scheduled auto-publish', async () => {
      vi.resetModules();
      const { onRequestGet: freshFeedGet } = await import('../functions/api/feed/index');
      const { _resetRateLimitStore } = await import('../functions/_lib/rateLimit');
      _resetRateLimitStore();

      let capturedFollowingBody: Record<string, unknown> | null = null;
      const waitUntilSpy = vi.fn();

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
        const str = String(url);
        if (str.includes('/auth/v1/user')) {
          return new Response(JSON.stringify({ id: '123e4567-e89b-42d3-a456-426614174000', email: 'u@pulse.video' }), { status: 200 });
        }
        if (str.includes('/rest/v1/subscriptions')) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (str.includes('/rest/v1/rpc/publish_due_scheduled_videos')) {
          return new Response('0', { status: 200 });
        }
        if (str.includes('/rest/v1/rpc/get_following_feed')) {
          capturedFollowingBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
          return new Response(JSON.stringify([]), { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      });

      const cursorId = '223e4567-e89b-42d3-a456-426614174111';
      const req = new Request(
        `https://pulse.video/api/feed?mode=following&cursor=2026-12-07T10:00:00Z&cursor_id=${cursorId}`,
        {
          headers: { Cookie: '__Host-pulse_access=valid-jwt' },
        }
      );

      const res = await freshFeedGet({ request: req, env, waitUntil: waitUntilSpy });
      expect(res.status).toBe(200);
      expect(waitUntilSpy).toHaveBeenCalledTimes(1);
      expect(capturedFollowingBody).toEqual(
        expect.objectContaining({
          p_cursor_created_at: '2026-12-07T10:00:00.000Z',
          p_cursor_id: cursorId,
        })
      );
    });

    it('filters /watch/:videoId OG queries by publish_at <= now()', async () => {
      let queriedUrl = '';
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
        queriedUrl = String(url);
        return new Response(JSON.stringify([]), { status: 200 });
      });

      const res = await watchGet({
        request: new Request('https://pulse.video/watch/123e4567-e89b-42d3-a456-426614174000'),
        env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'anon-key' },
        params: { videoId: '123e4567-e89b-42d3-a456-426614174000' },
      });

      expect(res.status).toBe(404);
      expect(decodeURIComponent(queriedUrl)).toContain('publish_at.is.null,publish_at.lte.');
    });
  });

  describe('Player, Feed Switcher & Draft Isolation Fixes', () => {
    it('syncs CarouselPlayer audio.muted reactively when global mute state toggles', () => {
      const { container } = render(
        <CarouselPlayer
          slides={[{ url: 'https://cdn.pulse.video/s1.webp' }]}
          audioUrl="https://cdn.pulse.video/song.mp3"
          slotState="active"
        />
      );

      const audio = container.querySelector('audio') as HTMLAudioElement;
      expect(audio).not.toBeNull();
      expect(audio.muted).toBe(true);

      act(() => {
        setIsMuted(false);
      });
      expect(audio.muted).toBe(false);

      act(() => {
        setIsMuted(true);
      });
      expect(audio.muted).toBe(true);
    });

    it('resets scrollTop when switching feedMode between For You and Following', () => {
      const videos = [makeVideo({ id: 'v1' }), makeVideo({ id: 'v2' })];
      const { container, rerender } = render(
        <VideoFeed
          videos={videos}
          tier="free"
          hasMore={false}
          loadingMore={false}
          onLoadMore={vi.fn()}
          onUpgrade={vi.fn()}
          onRequireAuth={vi.fn()}
          onSearch={vi.fn()}
          feedMode="for_you"
          onFeedModeChange={vi.fn()}
        />
      );

      const scrollEl = container.querySelector('.feed-scroll-container') as HTMLDivElement;
      scrollEl.scrollTop = 900;

      rerender(
        <VideoFeed
          videos={videos}
          tier="free"
          hasMore={false}
          loadingMore={false}
          onLoadMore={vi.fn()}
          onUpgrade={vi.fn()}
          onRequireAuth={vi.fn()}
          onSearch={vi.fn()}
          feedMode="following"
          onFeedModeChange={vi.fn()}
        />
      );

      expect(scrollEl.scrollTop).toBe(0);
    });

    it('scopes local creator drafts per userId and enforces 15-draft cap per owner', async () => {
      for (let i = 1; i <= 17; i += 1) {
        await saveUploadDraft(
          {
            title: `User A Draft ${i}`,
            description: '',
            visibility: 'public',
            commentsEnabled: true,
            mode: 'url',
            videoUrl: `https://cdn.pulse.video/${i}.mp4`,
            thumbnailUrl: '',
            duration: '10',
            coverTimestamp: 1,
            scheduledAt: '',
          },
          'user-a'
        );
      }
      await saveUploadDraft(
        {
          title: 'User B Private Draft',
          description: '',
          visibility: 'private',
          commentsEnabled: true,
          mode: 'url',
          videoUrl: 'https://cdn.pulse.video/b.mp4',
          thumbnailUrl: '',
          duration: '10',
          coverTimestamp: 1,
          scheduledAt: '',
        },
        'user-b'
      );

      const draftsA = await listUploadDrafts('user-a');
      const draftsB = await listUploadDrafts('user-b');
      const guestDrafts = await listUploadDrafts(null);
      expect(draftsA).toHaveLength(15);
      expect(draftsA.every((d) => d.title.startsWith('User A'))).toBe(true);
      expect(draftsB).toHaveLength(1);
      expect(draftsB[0].title).toBe('User B Private Draft');
      expect(guestDrafts).toHaveLength(0);

      // Signed-out guest cannot delete a signed-in user's draft
      await deleteUploadDraft(draftsB[0].id, null);
      expect(await listUploadDrafts('user-b')).toHaveLength(1);
    });

    it('rejects 0-byte video and image files in client validation', () => {
      const emptyVideo = new File([], 'empty.mp4', { type: 'video/mp4' });
      const emptyImage = new File([], 'empty.jpg', { type: 'image/jpeg' });
      expect(validateVideoFile(emptyVideo).valid).toBe(false);
      expect(validateImageFile(emptyImage).valid).toBe(false);
    });

    it('displays international USD card tips separately from withdrawable GHS balance in CreatorStudioScreen', async () => {
      vi.stubEnv('VITE_MONETIZATION_ENABLED', 'true');
      vi.spyOn(supabase.auth, 'getUser').mockResolvedValueOnce({
        data: { user: { id: 'creator-1', email: 'c@pulse.video' } as never },
        error: null,
      });
      vi.spyOn(supabase, 'from').mockReturnValue({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { tips_enabled: true }, error: null }),
          }),
        }),
      } as never);
      vi.spyOn(creatorStudioService, 'getCreatorStudioOverview').mockResolvedValueOnce({
        summary: {
          days: 30,
          video_count: 1,
          followers: 10,
          impressions: 100,
          views: 50,
          completes: 25,
          avg_completion_rate: 0.5,
          likes: 10,
          saves: 2,
          shares: 1,
          comments: 1,
          tips_net_pesewas: 2500,
          tips_net_usd_cents: 450,
          tips_count: 2,
          small_creator_boost_active: false,
        },
        videos: [],
      });
      vi.spyOn(creatorStudioService, 'getCreatorPayoutProfile').mockResolvedValueOnce(null);
      vi.spyOn(creatorStudioService, 'getReceivedCreatorTips').mockResolvedValueOnce([]);
      vi.spyOn(creatorStudioService, 'getCreatorPayoutSummary').mockResolvedValueOnce({
        lifetime_net_pesewas: 2500,
        usd_net_cents: 450,
        pending_payout_pesewas: 0,
        paid_payout_pesewas: 0,
        available_balance_pesewas: 2500,
        has_active_request: false,
        min_payout_pesewas: 2000,
      });
      vi.spyOn(creatorStudioService, 'getCreatorPayoutRequests').mockResolvedValueOnce([]);

      render(<CreatorStudioScreen onBack={vi.fn()} />);

      fireEvent.click(await screen.findByRole('button', { name: /Dash Earnings/i }));
      expect(await screen.findByText('GHS 25.00')).toBeInTheDocument();
      expect(screen.getByText(/\+ \$4\.50 USD/i)).toBeInTheDocument();
      expect(screen.getByText(/International Card Tips: \$4\.50 USD lifetime/i)).toBeInTheDocument();
    });
  });
});
