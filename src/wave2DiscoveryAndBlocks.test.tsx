import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TopBar } from '@/components/TopBar';
import { VideoCaption } from '@/components/video-card/VideoCaption';
import { TagScreen } from '@/components/TagScreen';
import { VideoOptionsCard } from '@/components/options/VideoOptionsCard';
import { BlockedAccountsSection } from '@/components/settings/BlockedAccountsSection';
import * as userBlocksService from '@/services/userBlocksService';
import type { Video } from '@/types';

const mockPublicFrom = vi.fn();

vi.mock('@/services/supabase', () => ({
  publicSupabase: {
    from: (...args: unknown[]) => mockPublicFrom(...args),
  },
  supabase: {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'viewer-1' } } }),
    },
    from: vi.fn(),
    rpc: vi.fn(),
  },
}));

const sampleVideo: Video = {
  id: 'vid-1',
  title: 'Accra Nightlife #accra #ghana',
  description: 'Weekend vibes #afrobeats',
  video_url: 'https://cdn.pulse.video/v1.mp4',
  thumbnail_url: null,
  duration_seconds: 20,
  uploader_id: 'creator-1',
  uploader: { id: 'creator-1', display_name: 'Kofi', avatar_url: null },
  is_active: true,
  view_count: 100,
  like_count: 20,
  comment_count: 3,
  share_count: 2,
  created_at: '2026-12-07T00:00:00Z',
};

describe('Wave 2: Discovery, Feed Switcher, Hashtags & Persistent Blocking', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('SQL Migration 20261207000002', () => {
    const sql = readFileSync(
      resolve(
        process.cwd(),
        'supabase/migrations/20261207000002_wave2_following_search_tags_blocks.sql'
      ),
      'utf8'
    );

    it('creates user_blocks with owner-only RLS, get_following_feed, creator search, and trending tags', () => {
      expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.user_blocks');
      expect(sql).toContain('CHECK (blocker_id <> blocked_id)');
      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.get_following_feed');
      expect(sql).toContain('REVOKE ALL ON FUNCTION public.get_following_feed(integer, uuid, timestamptz) FROM PUBLIC, anon, authenticated');
      expect(sql).toContain('idx_profiles_display_name_trgm');
      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.search_public_creators');
      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.get_trending_tags');
    });
  });

  describe('TopBar: For You | Following Switcher', () => {
    it('renders For You and Following tabs and triggers mode changes', () => {
      const onFeedModeChange = vi.fn();
      render(
        <TopBar
          tier="free"
          onUpgrade={vi.fn()}
          onSearch={vi.fn()}
          feedMode="for_you"
          onFeedModeChange={onFeedModeChange}
        />
      );

      const forYouTab = screen.getByRole('tab', { name: 'For You' });
      const followingTab = screen.getByRole('tab', { name: 'Following' });
      expect(forYouTab).toHaveAttribute('aria-selected', 'true');
      expect(followingTab).toHaveAttribute('aria-selected', 'false');

      fireEvent.click(followingTab);
      expect(onFeedModeChange).toHaveBeenCalledWith('following');
    });
  });

  describe('VideoCaption: Clickable #Hashtags', () => {
    it('renders hashtag buttons and stops click propagation to video surface', () => {
      const parentClick = vi.fn();
      const onOpenTag = vi.fn();

      render(
        <div onClick={parentClick}>
          <VideoCaption
            creatorName="Kofi"
            title="Accra Nightlife #Accra"
            description="Good vibes #ghana"
            expanded={true}
            onToggleExpand={vi.fn()}
            onOpenChannel={vi.fn()}
            onOpenTag={onOpenTag}
          />
        </div>
      );

      fireEvent.click(screen.getByRole('button', { name: '#Accra' }));
      expect(onOpenTag).toHaveBeenCalledWith('accra');
      expect(parentClick).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: '#ghana' }));
      expect(onOpenTag).toHaveBeenCalledWith('ghana');
    });
  });

  describe('TagScreen', () => {
    it('loads reels containing the requested hashtag and triggers playback', async () => {
      mockPublicFrom.mockImplementation((table: string) => {
        if (table === 'videos') {
          return {
            select: () => ({
              contains: () => ({
                eq: () => ({
                  in: () => ({
                    in: () => ({
                      order: () => ({
                        limit: async () => ({ data: [sampleVideo], error: null }),
                      }),
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({ in: async () => ({ data: [], error: null }) }),
        };
      });

      const onPlayVideo = vi.fn();
      render(<TagScreen tag="accra" onBack={vi.fn()} onPlayVideo={onPlayVideo} />);

      expect(await screen.findByText('#accra')).toBeInTheDocument();
      expect(await screen.findByText(/Accra Nightlife/i)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Accra Nightlife/i }));
      expect(onPlayVideo).toHaveBeenCalledWith(sampleVideo, [sampleVideo]);
    });
  });

  describe('VideoOptionsCard: Not Interested & Block Creator', () => {
    it('shows Not interested and Block @Kofi for non-owners and hides them for owners', () => {
      const onNotInterested = vi.fn();
      const onBlockCreator = vi.fn();

      const { rerender } = render(
        <VideoOptionsCard
          video={sampleVideo}
          shareCount={2}
          saved={false}
          saving={false}
          isOwner={false}
          onShare={vi.fn()}
          onCopyLink={vi.fn()}
          onSave={vi.fn()}
          onNotInterested={onNotInterested}
          onBlockCreator={onBlockCreator}
          onOpenReport={vi.fn()}
          onClose={vi.fn()}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: /Not interested/i }));
      expect(onNotInterested).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('button', { name: /Block @Kofi/i }));
      expect(onBlockCreator).toHaveBeenCalledTimes(1);

      rerender(
        <VideoOptionsCard
          video={sampleVideo}
          shareCount={2}
          saved={false}
          saving={false}
          isOwner={true}
          onShare={vi.fn()}
          onCopyLink={vi.fn()}
          onSave={vi.fn()}
          onNotInterested={onNotInterested}
          onBlockCreator={onBlockCreator}
          onOpenReport={vi.fn()}
          onClose={vi.fn()}
        />
      );

      expect(screen.queryByRole('button', { name: /Not interested/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Block @Kofi/i })).not.toBeInTheDocument();
    });
  });

  describe('BlockedAccountsSection', () => {
    it('expands blocked accounts list and unblocks a creator', async () => {
      vi.spyOn(userBlocksService, 'getBlockedAccounts').mockResolvedValueOnce([
        {
          blocked_id: 'bad-user-1',
          created_at: '2026-12-07T00:00:00Z',
          display_name: 'Spammer',
          avatar_url: null,
        },
      ]);
      const unblockSpy = vi.spyOn(userBlocksService, 'unblockUser').mockResolvedValueOnce(undefined);

      render(<BlockedAccountsSection signedIn={true} />);

      fireEvent.click(screen.getByRole('button', { name: /Blocked accounts/i }));
      expect(await screen.findByText('Spammer')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Unblock' }));
      await waitFor(() => {
        expect(unblockSpy).toHaveBeenCalledWith('bad-user-1');
      });
      expect(screen.queryByText('Spammer')).not.toBeInTheDocument();
    });
  });
});
