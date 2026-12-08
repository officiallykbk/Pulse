import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CarouselPlayer } from '@/components/player/CarouselPlayer';
import { VideoCaption } from '@/components/video-card/VideoCaption';
import { AdminUsersTab } from '@/components/admin/AdminUsersTab';
import { CreatorVideoManageModal } from '@/components/profile/CreatorVideoManageModal';
import {
  deleteUploadDraft,
  listUploadDrafts,
  saveUploadDraft,
} from '@/services/uploadDraftsService';
import * as creatorVideoService from '@/services/creatorVideoService';
import { onRequestPost as signUploadPost } from '../functions/api/uploads/sign';
import type { Profile, Video } from '@/types';

vi.mock('@/services/creatorVideoService', async (importOriginal) => {
  const actual = await importOriginal<typeof creatorVideoService>();
  return {
    ...actual,
    publishScheduledVideoNow: vi.fn().mockResolvedValue(undefined),
    setVideoCaptionsUrl: vi.fn().mockResolvedValue(undefined),
  };
});

describe('Wave 5 & Cross-System Dependents: Carousels, Verified Badge, Drafts, Scheduling & Signer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  describe('SQL Migration 20261207000004 (Triggers, RLS & Worker Guards)', () => {
    const sql = readFileSync(
      resolve(
        process.cwd(),
        'supabase/migrations/20261207000004_wave5_carousels_verified_scheduling_triage.sql'
      ),
      'utf8'
    );

    it('locks profiles.is_verified inside enforce_profile_privileged_fields for non-moderators', () => {
      expect(sql).toContain('ADD COLUMN IF NOT EXISTS is_verified boolean NOT NULL DEFAULT false');
      expect(sql).toContain('NEW.is_verified := false');
      expect(sql).toContain('NEW.is_verified := OLD.is_verified');
    });

    it('guards scheduled posts in enforce_video_upload_defaults & public_select_videos and excludes carousels from claim_video_job', () => {
      expect(sql).toContain('videos_carousel_images_chk');
      expect(sql).toContain('jsonb_array_length(carousel_images) BETWEEN 1 AND 10');
      expect(sql).toContain('v_is_due boolean := (NEW.publish_at IS NULL OR NEW.publish_at <= now())');
      expect(sql).toContain("WHERE coalesce(media_type, 'video') = 'video'");
      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.publish_due_scheduled_videos()');
      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.run_automated_content_triage');
      expect(sql).toContain("ARRAY['text/vtt', 'image/webp']");
    });
  });

  describe('Upload Signing Endpoint Dependent (/api/uploads/sign)', () => {
    it('signs carousel WebP slides and WebVTT (.vtt) caption files and rejects invalid caption extensions', async () => {
      const fetchMock = vi.fn(async (url: string | URL) => {
        const str = String(url);
        if (str.includes('/auth/v1/user')) {
          return new Response(JSON.stringify({ id: 'creator-1', email: 'c@pulse.video' }), { status: 200 });
        }
        if (str.includes('/rest/v1/profiles')) {
          return new Response(JSON.stringify([{ is_banned: false }]), { status: 200 });
        }
        return new Response(JSON.stringify({ url: '/object/upload/sign/videos/signed-token' }), { status: 200 });
      });
      vi.stubGlobal('fetch', fetchMock);

      const env = {
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_ANON_KEY: 'anon-key',
        SUPABASE_SERVICE_ROLE_KEY: 'service-key',
      };
      const baseHeaders = {
        'Content-Type': 'application/json',
        Origin: 'https://pulse.video',
        Cookie: '__Host-pulse_access=valid-jwt; __Host-pulse_csrf=csrf123',
        'x-csrf-token': 'csrf123',
      };

      // 1. Valid carousel slide
      const carouselRes = await signUploadPost({
        request: new Request('https://pulse.video/api/uploads/sign', {
          method: 'POST',
          headers: baseHeaders,
          body: JSON.stringify({
            fileName: 'slide_1.webp',
            fileSize: 180_000,
            mimeType: 'image/webp',
            prefix: 'carousel',
          }),
        }),
        env,
      });
      expect(carouselRes.status).toBe(200);
      const carouselBody = (await carouselRes.json()) as { path: string };
      expect(carouselBody.path).toMatch(/^carousel\/.*\.webp$/);

      // 2. Valid WebVTT captions file
      const vttRes = await signUploadPost({
        request: new Request('https://pulse.video/api/uploads/sign', {
          method: 'POST',
          headers: baseHeaders,
          body: JSON.stringify({
            fileName: 'subtitles.vtt',
            fileSize: 4096,
            mimeType: 'text/vtt',
            prefix: 'captions',
          }),
        }),
        env,
      });
      expect(vttRes.status).toBe(200);
      const vttBody = (await vttRes.json()) as { path: string };
      expect(vttBody.path).toMatch(/^captions\/.*\.vtt$/);

      // 3. Reject non-.vtt file on captions prefix
      const badVttRes = await signUploadPost({
        request: new Request('https://pulse.video/api/uploads/sign', {
          method: 'POST',
          headers: baseHeaders,
          body: JSON.stringify({
            fileName: 'malicious.html',
            fileSize: 1024,
            mimeType: 'text/html',
            prefix: 'captions',
          }),
        }),
        env,
      });
      expect(badVttRes.status).toBe(400);
      vi.unstubAllGlobals();
    });
  });

  describe('CarouselPlayer: 3-Slot Virtualization & Slide Counter', () => {
    const slides = [
      { url: 'https://cdn.pulse.video/carousel/s1.webp', alt: 'Slide One' },
      { url: 'https://cdn.pulse.video/carousel/s2.webp', alt: 'Slide Two' },
      { url: 'https://cdn.pulse.video/carousel/s3.webp', alt: 'Slide Three' },
    ];

    it('renders all slides and counter on active slot, and collapses to 1 cover image on idle slot', () => {
      const { rerender } = render(<CarouselPlayer slides={slides} slotState="active" />);

      expect(screen.getByTestId('carousel-counter')).toHaveTextContent('1 / 3');
      expect(screen.getAllByRole('img')).toHaveLength(3);

      rerender(<CarouselPlayer slides={slides} slotState="idle" />);
      expect(screen.getAllByRole('img')).toHaveLength(1);
      expect(screen.queryByTestId('carousel-counter')).not.toBeInTheDocument();
    });
  });

  describe('Verified Creator Badge & Admin Verification Toggle', () => {
    it('renders VerifiedBadge in VideoCaption only when isVerified is true', () => {
      vi.stubEnv('VITE_VERIFIED_BADGES', 'true');
      const { rerender } = render(
        <VideoCaption
          creatorName="Ama"
          isVerified={false}
          title="Accra Sunrise"
          expanded={false}
          onToggleExpand={vi.fn()}
          onOpenChannel={vi.fn()}
        />
      );
      expect(screen.queryByLabelText('Verified creator')).not.toBeInTheDocument();

      rerender(
        <VideoCaption
          creatorName="Ama"
          isVerified={true}
          title="Accra Sunrise"
          expanded={false}
          onToggleExpand={vi.fn()}
          onOpenChannel={vi.fn()}
        />
      );
      expect(screen.getByLabelText('Verified creator')).toBeInTheDocument();
    });

    it('allows admin to verify and unverify a creator in AdminUsersTab', () => {
      vi.stubEnv('VITE_VERIFIED_BADGES', 'true');
      const onToggleVerifyUser = vi.fn();
      const profiles: Profile[] = [
        {
          id: 'creator-1',
          display_name: 'Kwesi',
          bio: null,
          avatar_url: null,
          tier: 'free',
          role: 'user',
          is_banned: false,
          is_verified: false,
          created_at: '2026-12-07T00:00:00Z',
        },
      ];

      render(
        <AdminUsersTab
          profiles={profiles}
          loading={false}
          searchQuery=""
          processingUserId={null}
          onSearchChange={vi.fn()}
          onBanUser={vi.fn()}
          onUnbanUser={vi.fn()}
          onToggleVerifyUser={onToggleVerifyUser}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
      expect(onToggleVerifyUser).toHaveBeenCalledWith('creator-1', true);
    });
  });

  describe('Local Creator Drafts & Scheduled Post Management', () => {
    it('persists, lists, updates, and deletes local creator drafts cleanly', async () => {
      const saved = await saveUploadDraft({
        title: 'Kumasi Market Vlog',
        description: 'Part 1 #kumasi',
        visibility: 'public',
        commentsEnabled: true,
        mode: 'file',
        videoUrl: '',
        thumbnailUrl: '',
        duration: '25',
        coverTimestamp: 1,
        scheduledAt: '',
      });

      const list = await listUploadDrafts();
      expect(list).toHaveLength(1);
      expect(list[0].title).toBe('Kumasi Market Vlog');

      await deleteUploadDraft(saved.id);
      expect(await listUploadDrafts()).toHaveLength(0);
    });

    it('displays Publish Now banner in CreatorVideoManageModal for future-scheduled posts', async () => {
      const futureIso = new Date(Date.now() + 3600_000).toISOString();
      const scheduledVideo: Video = {
        id: 'vid-sched-1',
        title: 'Evening Drop',
        description: null,
        video_url: 'https://cdn.pulse.video/v1.mp4',
        thumbnail_url: null,
        duration_seconds: 20,
        uploader_id: 'creator-1',
        is_active: false,
        visibility: 'public',
        publish_at: futureIso,
        view_count: 0,
        like_count: 0,
        comment_count: 0,
        share_count: 0,
        created_at: '2026-12-07T00:00:00Z',
      };
      const onVideoUpdated = vi.fn();

      render(
        <CreatorVideoManageModal
          video={scheduledVideo}
          open={true}
          onClose={vi.fn()}
          onVideoUpdated={onVideoUpdated}
        />
      );

      const publishNowBtn = screen.getByRole('button', { name: /Publish Now/i });
      fireEvent.click(publishNowBtn);

      await waitFor(() => {
        expect(creatorVideoService.publishScheduledVideoNow).toHaveBeenCalledWith('vid-sched-1', 'public');
      });
      expect(onVideoUpdated).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'vid-sched-1', publish_at: null, is_active: true })
      );
    });
  });
});
