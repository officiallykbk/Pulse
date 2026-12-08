import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CreatorStudioScreen } from '@/components/CreatorStudioScreen';
import { NotificationsScreen } from '@/components/NotificationsScreen';
import { ChannelProfileInfo } from '@/components/channel/ChannelProfileInfo';
import { SoundScreen } from '@/components/SoundScreen';
import { TipCreatorModal } from '@/components/TipCreatorModal';
import { CommentsSheet } from '@/components/CommentsSheet';
import * as moolreService from '@/services/moolre';
import * as paystackService from '@/services/paystack';

const mockGetCreatorStudioOverview = vi.fn();
const mockGetCreatorPayoutProfile = vi.fn();
const mockSaveCreatorPayoutProfile = vi.fn();
const mockGetReceivedCreatorTips = vi.fn();

vi.mock('@/services/creatorStudioService', () => ({
  MIN_PAYOUT_PESEWAS: 2000,
  getCreatorStudioOverview: (...args: unknown[]) => mockGetCreatorStudioOverview(...args),
  getCreatorPayoutProfile: (...args: unknown[]) => mockGetCreatorPayoutProfile(...args),
  saveCreatorPayoutProfile: (...args: unknown[]) => mockSaveCreatorPayoutProfile(...args),
  getReceivedCreatorTips: (...args: unknown[]) => mockGetReceivedCreatorTips(...args),
  getCreatorPayoutSummary: async () => ({
    lifetime_net_pesewas: 2700,
    pending_payout_pesewas: 0,
    paid_payout_pesewas: 0,
    available_balance_pesewas: 2700,
    has_active_request: false,
    min_payout_pesewas: 2000,
  }),
  getCreatorPayoutRequests: async () => [],
  requestCreatorPayout: vi.fn(),
}));

const mockGetNotifications = vi.fn();
const mockMarkNotificationsRead = vi.fn();

vi.mock('@/services/notificationsService', () => ({
  getNotifications: (...args: unknown[]) => mockGetNotifications(...args),
  markNotificationsRead: (...args: unknown[]) => mockMarkNotificationsRead(...args),
}));

const mockSetPinnedComment = vi.fn();
vi.mock('@/services/creatorVideoService', () => ({
  setPinnedComment: (...args: unknown[]) => mockSetPinnedComment(...args),
}));

const mockPublicFrom = vi.fn();
const mockAuthGetUser = vi.fn();
const mockSupabaseFrom = vi.fn();
const mockSupabaseRpc = vi.fn();

vi.mock('@/services/supabase', () => ({
  publicSupabase: {
    from: (...args: unknown[]) => mockPublicFrom(...args),
  },
  supabase: {
    auth: {
      getUser: (...args: unknown[]) => mockAuthGetUser(...args),
    },
    from: (...args: unknown[]) => mockSupabaseFrom(...args),
    rpc: (...args: unknown[]) => mockSupabaseRpc(...args),
  },
}));

describe('Creator Gap Plan (Phases 1–5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('VITE_MONETIZATION_ENABLED', 'true');
  });

  describe('Database Migration 20261206000002', () => {
    const sql = readFileSync(
      resolve(
        process.cwd(),
        'supabase/migrations/20261206000002_creator_gap_studio_comments_inbox_sounds_tips.sql'
      ),
      'utf8'
    );

    it('defines Phase 1 Studio RPCs and Phase 2 comment moderation controls', () => {
      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.get_creator_studio_overview');
      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.get_creator_video_insights');
      expect(sql).toContain('ADD COLUMN IF NOT EXISTS comments_enabled boolean NOT NULL DEFAULT true');
      expect(sql).toContain('ADD COLUMN IF NOT EXISTS pinned_comment_id uuid');
      expect(sql).toContain('delete_own_or_admin_comment');
      expect(sql).toContain('creator_liked boolean');
    });

    it('defines Phase 3 notifications triggers and Phase 5 service-role-only creator_tips', () => {
      expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.notifications');
      expect(sql).toContain('trg_notify_on_like');
      expect(sql).toContain('trg_notify_on_comment');
      expect(sql).toContain('trg_notify_on_follow');
      expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.creator_payout_profiles');
      expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.creator_tips');
      expect(sql).toContain('trg_notify_on_tip');
      // Clients must NEVER have an INSERT policy on creator_tips
      expect(sql).not.toMatch(/CREATE POLICY .* ON public\.creator_tips\s+FOR INSERT/i);
    });
  });

  describe('Database Migration 20261206000003 (Post-Implementation Hardening)', () => {
    const fixSql = readFileSync(
      resolve(
        process.cwd(),
        'supabase/migrations/20261206000003_fix_creator_gap_feed_columns_and_tip_guards.sql'
      ),
      'utf8'
    );

    it('exposes Creator Gap columns in get_feed, secures comment triggers, and constrains external_url', () => {
      expect(fixSql).toContain('uploader_tips_enabled boolean');
      expect(fixSql).toContain('comments_enabled boolean');
      expect(fixSql).toContain('pinned_comment_id uuid');
      expect(fixSql).toContain('audio_track_id text');
      expect(fixSql).toContain('audio_title text');
      expect(fixSql).toContain('profiles_external_url_https_chk');
      expect(fixSql).toMatch(/CREATE OR REPLACE FUNCTION public\.on_comment_created\(\)[\s\S]*SECURITY DEFINER/);
      expect(fixSql).toMatch(/CREATE OR REPLACE FUNCTION public\.on_comment_deleted\(\)[\s\S]*SECURITY DEFINER/);
      expect(fixSql).toContain('Pinned comment must belong to this video');
    });
  });

  describe('Phase 1: CreatorStudioScreen', () => {
    it('renders studio KPIs, small-creator boost banner, and saves MoMo payout settings', async () => {
      mockAuthGetUser.mockResolvedValue({ data: { user: { id: 'creator-1' } } });
      mockSupabaseFrom.mockImplementation((table: string) => {
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { tips_enabled: true }, error: null }),
              }),
            }),
          };
        }
        return {};
      });
      mockGetCreatorStudioOverview.mockResolvedValue({
        summary: {
          days: 30,
          video_count: 3,
          followers: 120,
          impressions: 6000,
          views: 4200,
          completes: 3024,
          avg_completion_rate: 0.72,
          likes: 510,
          saves: 63,
          shares: 18,
          comments: 44,
          tips_net_pesewas: 2700,
          tips_count: 3,
          small_creator_boost_active: true,
        },
        videos: [
          {
            id: 'v1',
            title: 'Accra Street Food',
            thumbnail_url: null,
            status: 'published',
            visibility: 'public',
            is_active: true,
            comments_enabled: true,
            created_at: '2026-12-01T10:00:00Z',
            impressions: 3500,
            views: 2500,
            completes: 1950,
            completion_rate: 0.78,
            likes: 300,
            saves: 40,
            shares: 10,
            comments: 20,
            median_first_frame_ms: 420,
            hidden_audience_eligible: true,
          },
        ],
      });
      mockGetCreatorPayoutProfile.mockResolvedValue({
        momo_network: 'MTN',
        momo_number: '0241234567',
        account_name: 'Kwame Mensah',
      });
      mockGetReceivedCreatorTips.mockResolvedValue([
        {
          id: 'tip-1',
          tipper_id: 'fan-1',
          creator_id: 'creator-1',
          video_id: 'v1',
          currency: 'GHS',
          gross_amount_pesewas: 1000,
          platform_fee_pesewas: 100,
          net_amount_pesewas: 900,
          payment_provider: 'moolre',
          payment_reference: 'ref-tip-1',
          message: 'Love this!',
          created_at: '2026-12-05T12:00:00Z',
        },
      ]);
      mockSaveCreatorPayoutProfile.mockResolvedValue(undefined);

      render(<CreatorStudioScreen onBack={vi.fn()} />);

      expect(await screen.findByText(/Small-Creator Discovery Boost Active/i)).toBeInTheDocument();
      expect(screen.getByText(/4\.2K views/i)).toBeInTheDocument();
      expect(screen.getByText('Accra Street Food')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Dash Earnings/i }));
      expect((await screen.findAllByText(/GHS 27\.00/)).length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText(/Love this!/)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Save.*Payout/i }));
      await waitFor(() => {
        expect(mockSaveCreatorPayoutProfile).toHaveBeenCalledWith(
          'creator-1',
          {
            momo_network: 'MTN',
            momo_number: '0241234567',
            account_name: 'Kwame Mensah',
          },
          true
        );
      });
    });
  });

  describe('Phase 2: CommentsSheet creator moderation & pinning', () => {
    it('shows disabled-comments notice when commentsEnabled is false', async () => {
      mockAuthGetUser.mockResolvedValue({ data: { user: { id: 'viewer-1' } } });
      mockSupabaseFrom.mockImplementation((table: string) => {
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { is_banned: false, ban_reason: null }, error: null }),
              }),
              in: async () => ({ data: [], error: null }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: async () => ({ data: [], error: null }),
              }),
            }),
          }),
        };
      });

      render(
        <CommentsSheet
          open={true}
          videoId="vid-1"
          videoOwnerId="creator-1"
          commentsEnabled={false}
          onClose={vi.fn()}
          onRequireAuth={vi.fn()}
        />
      );

      expect(
        await screen.findByText(/Comments are turned off for this video/i)
      ).toBeInTheDocument();
    });

    it('sorts pinned comment first, renders Liked by creator badge, and allows creator to delete viewer comments', async () => {
      mockAuthGetUser.mockResolvedValue({ data: { user: { id: 'creator-1' } } });
      mockSupabaseFrom.mockImplementation((table: string) => {
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { is_banned: false, ban_reason: null }, error: null }),
              }),
              in: async () => ({
                data: [
                  { id: 'fan-1', display_name: 'Fan One', avatar_url: null },
                  { id: 'fan-2', display_name: 'Fan Two', avatar_url: null },
                ],
                error: null,
              }),
            }),
          };
        }
        if (table === 'comments') {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: async () => ({
                    data: [
                      {
                        id: 'c-1',
                        video_id: 'vid-1',
                        user_id: 'fan-1',
                        parent_id: null,
                        text: 'First normal comment',
                        created_at: '2026-12-06T10:00:00Z',
                      },
                      {
                        id: 'c-2',
                        video_id: 'vid-1',
                        user_id: 'fan-2',
                        parent_id: null,
                        text: 'This one is pinned!',
                        created_at: '2026-12-06T09:00:00Z',
                      },
                    ],
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        return {};
      });
      mockSupabaseRpc.mockResolvedValue({
        data: [
          {
            comment_id: 'c-2',
            like_count: 5,
            dislike_count: 0,
            my_reaction: 'like',
            creator_liked: true,
          },
        ],
        error: null,
      });

      render(
        <CommentsSheet
          open={true}
          videoId="vid-1"
          videoOwnerId="creator-1"
          commentsEnabled={true}
          pinnedCommentId="c-2"
          onClose={vi.fn()}
          onRequireAuth={vi.fn()}
        />
      );

      expect(await screen.findByText('This one is pinned!')).toBeInTheDocument();
      expect(screen.getByText('Pinned')).toBeInTheDocument();
      expect(screen.getByText('Liked by creator')).toBeInTheDocument();
      // Creator can delete viewer comments
      expect(screen.getAllByRole('button', { name: 'Delete comment' }).length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('Phase 3: NotificationsScreen', () => {
    it('renders activity items, filters by Dashes, and deep-links on click', async () => {
      mockGetNotifications.mockResolvedValue([
        {
          id: 'n-1',
          user_id: 'creator-1',
          actor_id: 'fan-1',
          actor: { id: 'fan-1', display_name: 'Ama', avatar_url: null },
          type: 'tip',
          video_id: 'vid-9',
          comment_id: null,
          payload: { net_amount_pesewas: 900, message: 'Keep going!' },
          is_read: false,
          created_at: '2026-12-06T12:00:00Z',
        },
        {
          id: 'n-2',
          user_id: 'creator-1',
          actor_id: 'fan-2',
          actor: { id: 'fan-2', display_name: 'Kofi', avatar_url: null },
          type: 'like',
          video_id: 'vid-8',
          comment_id: null,
          payload: {},
          is_read: true,
          created_at: '2026-12-06T11:00:00Z',
        },
      ]);
      mockMarkNotificationsRead.mockResolvedValue(true);

      const onOpenVideo = vi.fn();
      const onUnreadCountChange = vi.fn();

      render(
        <NotificationsScreen
          signedIn={true}
          onSignIn={vi.fn()}
          onOpenVideo={onOpenVideo}
          onOpenChannel={vi.fn()}
          onUnreadCountChange={onUnreadCountChange}
        />
      );

      expect(await screen.findByText('Ama')).toBeInTheDocument();
      expect(onUnreadCountChange).toHaveBeenCalledWith(1);

      fireEvent.click(screen.getByRole('button', { name: 'Dashes' }));
      expect(screen.getByText('Ama')).toBeInTheDocument();
      expect(screen.queryByText('Kofi')).not.toBeInTheDocument();

      fireEvent.click(screen.getByText(/sent you a Dash/i));
      expect(onOpenVideo).toHaveBeenCalledWith('vid-9');
    });
  });

  describe('Phase 4: Bio Link & SoundScreen', () => {
    it('labels WhatsApp bio links automatically and shows Dash button when tipsEnabled', () => {
      const onTipCreator = vi.fn();
      render(
        <ChannelProfileInfo
          displayName="Kofi Beats"
          avatarUrl={null}
          bio="Accra producer"
          externalUrl="https://wa.me/233241234567"
          tipsEnabled={true}
          isOwnChannel={false}
          followerCount={500}
          followingCount={10}
          totalLikes={9000}
          following={false}
          followBusy={false}
          onFollowAction={vi.fn()}
          onOpenOwnProfile={vi.fn()}
          onTipCreator={onTipCreator}
        />
      );

      expect(screen.getByRole('button', { name: /Chat on WhatsApp/i })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Dash/i }));
      expect(onTipCreator).toHaveBeenCalledTimes(1);
    });

    it('renders SoundScreen reels and triggers onUseSound', async () => {
      mockPublicFrom.mockReturnValue({
        select: () => ({
          eq: () => ({
            eq: () => ({
              in: () => ({
                in: () => ({
                  order: () => ({
                    limit: async () => ({
                      data: [
                        {
                          id: 'v-sound-1',
                          title: 'Afrobeats Bounce',
                          video_url: 'https://cdn.pulse.video/v1.mp4',
                          thumbnail_url: null,
                          duration_seconds: 15,
                          uploader_id: 'u1',
                          is_active: true,
                          view_count: 100,
                          like_count: 20,
                          comment_count: 2,
                          share_count: 1,
                          created_at: '2026-12-06T00:00:00Z',
                        },
                      ],
                    }),
                  }),
                }),
              }),
            }),
          }),
        }),
      });

      const onUseSound = vi.fn();
      render(
        <SoundScreen
          audioTrackId="track-accra-1"
          audioTitle="Original sound — Kofi Beats"
          onBack={vi.fn()}
          onPlayVideo={vi.fn()}
          onUseSound={onUseSound}
        />
      );

      expect(await screen.findByText('Original sound — Kofi Beats')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Use this sound/i }));
      expect(onUseSound).toHaveBeenCalledWith({
        audioTrackId: 'track-accra-1',
        audioTitle: 'Original sound — Kofi Beats',
      });
    });
  });

  describe('Phase 5: TipCreatorModal', () => {
    it('displays GHS presets and validates Mobile Money phone number', () => {
      render(
        <TipCreatorModal
          open={true}
          creatorId="creator-1"
          creatorName="Ama K"
          videoId="vid-1"
          onClose={vi.fn()}
        />
      );

      expect(screen.getByText(/Dash @Ama K/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'GHS 2' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'GHS 5' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'GHS 10' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'GHS 20' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'GHS 10' }));
      const submitBtn = screen.getByRole('button', { name: /Dash GHS 10\.00 via MoMo/i });
      fireEvent.submit(submitBtn.closest('form')!);
      expect(screen.getByText(/Enter your Mobile Money number/i)).toBeInTheDocument();

      const phoneInput = screen.getByPlaceholderText(/MoMo number/i);
      fireEvent.change(phoneInput, { target: { value: '123' } });
      fireEvent.submit(submitBtn.closest('form')!);
      expect(screen.getByText(/valid Ghana Mobile Money number/i)).toBeInTheDocument();
    });

    it('does not fall back to Paystack on HTTP 400 business rejection from Moolre initiate', async () => {
      const moolreSpy = vi
        .spyOn(moolreService, 'initiateMoolreCharge')
        .mockRejectedValueOnce(
          Object.assign(new Error('This creator is not accepting Dashes right now'), { status: 400 })
        );
      const paystackSpy = vi.spyOn(paystackService, 'openCheckout');

      render(
        <TipCreatorModal
          open={true}
          creatorId="creator-1"
          creatorName="Ama K"
          videoId="vid-1"
          onClose={vi.fn()}
        />
      );

      fireEvent.change(screen.getByPlaceholderText(/MoMo number/i), {
        target: { value: '0241234567' },
      });
      const submitBtn = screen.getByRole('button', { name: /Dash GHS 5\.00 via MoMo/i });
      fireEvent.submit(submitBtn.closest('form')!);

      expect(
        await screen.findByText(/This creator is not accepting Dashes right now/i)
      ).toBeInTheDocument();
      expect(moolreSpy).toHaveBeenCalledWith(
        expect.objectContaining({ purpose: 'tip', creatorId: 'creator-1', phoneNumber: '0241234567' })
      );
      expect(paystackSpy).not.toHaveBeenCalled();
    });

    it('renders retryable error UI on NotificationsScreen when loading fails', async () => {
      mockGetNotifications.mockRejectedValueOnce(new Error('Network offline'));

      render(
        <NotificationsScreen
          signedIn={true}
          onSignIn={vi.fn()}
          onOpenVideo={vi.fn()}
          onOpenChannel={vi.fn()}
        />
      );

      expect(await screen.findByText(/Couldn’t load Inbox/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Try again/i })).toBeInTheDocument();
    });
  });
});
