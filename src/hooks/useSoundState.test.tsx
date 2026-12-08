import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSoundState, getIsMuted, setIsMuted } from '@/hooks/useSoundState';
import { VideoCard } from '@/components/VideoCard';
import { makeVideo } from '@/test/helpers';
import { anonymousState } from '@/lib/anonymousState';
import { feedActions } from '@/lib/feedActions';

const supabaseState = vi.hoisted(() => ({ saved: false }));

vi.mock('@/services/supabase', () => ({
  supabase: {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: 'viewer-1' } }, error: null })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.maybeSingle = async () => ({
        data: table === 'saved_videos' && supabaseState.saved ? { video_id: 'video-1' } : null,
        error: null,
      });
      chain.insert = async () => {
        if (table === 'saved_videos') supabaseState.saved = true;
        return { error: null };
      };
      chain.delete = () => {
        if (table === 'saved_videos') supabaseState.saved = false;
        return chain;
      };
      chain.then = (resolve: (value: unknown) => void) => resolve({ data: null, error: null });
      return chain;
    },
    rpc: vi.fn(async () => ({ data: null, error: null })),
  },
}));

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

describe('Sound & Mute State System', () => {
  beforeEach(() => {
    // Reset to guaranteed initial load state (muted = true)
    setIsMuted(true);
    supabaseState.saved = false;
  });

  it('guarantees sound is muted by default on initial page load / refresh', () => {
    expect(getIsMuted()).toBe(true);

    const { result } = renderHook(() => useSoundState());
    expect(result.current.isMuted).toBe(true);
  });

  it('toggles mute state across the session and updates subscribers', () => {
    const { result } = renderHook(() => useSoundState());
    expect(result.current.isMuted).toBe(true);

    // Unmute
    act(() => {
      result.current.toggleMute();
    });
    expect(result.current.isMuted).toBe(false);
    expect(getIsMuted()).toBe(false);

    // Mute again
    act(() => {
      result.current.toggleMute();
    });
    expect(result.current.isMuted).toBe(true);
    expect(getIsMuted()).toBe(true);
  });

  it('renders the single card-owned mute control and toggles sound on click', async () => {
    const user = userEvent.setup();
    const video = makeVideo();

    render(
      <VideoCard
        video={video}
        isActive={true}
        tier="free"
        onRequireAuth={() => {}}
      />
    );

    const muteBtn = screen.getByTestId('mute-toggle-btn');
    expect(muteBtn).toBeInTheDocument();
    expect(muteBtn).toHaveAttribute('aria-label', 'Unmute sound');
    expect(screen.getByText('Muted')).toBeInTheDocument();

    // Click to unmute
    await user.click(muteBtn);
    expect(muteBtn).toHaveAttribute('aria-label', 'Mute sound');
    expect(screen.getByText('Sound')).toBeInTheDocument();
  });

  it('uses a single video tap to toggle play or pause', async () => {
    vi.useFakeTimers();
    const onPlayPause = vi.fn();
    const unsubscribe = feedActions.on('play-pause', onPlayPause);

    render(<VideoCard video={makeVideo()} isActive={false} tier="free" onRequireAuth={() => {}} />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    fireEvent.click(screen.getByTestId('video-tap-surface'));

    expect(onPlayPause).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(300));
    expect(onPlayPause).toHaveBeenCalledOnce();

    unsubscribe();
    vi.useRealTimers();
  });

  it('lets signed-in viewers save and unsave a video', async () => {
    const user = userEvent.setup();
    render(<VideoCard video={makeVideo()} isActive tier="free" onRequireAuth={() => {}} />);

    const saveButton = await screen.findByRole('button', { name: 'Save video' });
    await user.click(saveButton);
    expect(await screen.findByRole('button', { name: 'Remove from Saved' })).toBeInTheDocument();
  });

  it('lets a guest save a video locally without forcing signup', async () => {
    anonymousState.clearAll();
    const user = userEvent.setup();
    const onRequireAuth = vi.fn();
    render(<VideoCard video={makeVideo({ id: 'v-guest-1' })} isActive tier="anonymous" onRequireAuth={onRequireAuth} />);

    await user.click(await screen.findByRole('button', { name: 'Save video' }));
    expect(onRequireAuth).not.toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: 'Remove from Saved' })).toBeInTheDocument();
  });

  it('requires authentication when a guest reaches the 5-save limit', async () => {
    anonymousState.clearAll();
    const user = userEvent.setup();
    const onRequireAuth = vi.fn();
    // Fill up 5 saves
    for (let i = 1; i <= 5; i++) {
      anonymousState.toggleSaved(`fill-${i}`);
    }

    render(<VideoCard video={makeVideo({ id: 'v-guest-overflow' })} isActive tier="anonymous" onRequireAuth={onRequireAuth} />);

    await user.click(await screen.findByRole('button', { name: 'Save video' }));
    expect(onRequireAuth).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Keep your saved videos permanently' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Sign Up to Save Permanently' }));
    await waitFor(() => expect(onRequireAuth).toHaveBeenCalledWith(expect.objectContaining({ reason: 'save', resume: expect.any(Function) })));
  });

  it('exposes the full primary rail and opens a sharing-first sheet', async () => {
    const user = userEvent.setup();
    render(<VideoCard video={makeVideo({ share_count: 245 })} isActive tier="free" onRequireAuth={() => {}} />);

    expect(screen.getByRole('button', { name: /Follow @creator/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Like video/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Open comments/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save video' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'More video options' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Share video, 245 shares/i }));
    expect(await screen.findByRole('dialog', { name: 'Share this video' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy video link' })).toBeInTheDocument();
    expect(screen.getByText('Report video')).toBeInTheDocument();
  });

  it('navigates to the public channel when clicking the avatar or @handle, and only follows when clicking the + button', async () => {
    const user = userEvent.setup();
    const onOpenChannel = vi.fn();
    const video = makeVideo({
      uploader_id: 'creator-99',
      uploader: { id: 'creator-99', display_name: 'Kofi Beats', avatar_url: null },
    });

    render(
      <VideoCard
        video={video}
        isActive
        tier="free"
        onRequireAuth={vi.fn()}
        onOpenChannel={onOpenChannel}
      />
    );

    // 1. Clicking the @channelName in the caption navigates to the public channel without following
    await user.click(screen.getByRole('button', { name: "View @Kofi Beats's channel" }));
    expect(onOpenChannel).toHaveBeenCalledTimes(1);
    expect(onOpenChannel).toHaveBeenCalledWith({
      id: 'creator-99',
      display_name: 'Kofi Beats',
      avatar_url: null,
    });
    expect(screen.getByRole('button', { name: 'Follow @Kofi Beats' })).toBeInTheDocument();

    // 2. Clicking the profile avatar icon in the action rail navigates to the public channel without following
    await user.click(screen.getByRole('button', { name: "Visit @Kofi Beats's channel" }));
    expect(onOpenChannel).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Follow @Kofi Beats' })).toBeInTheDocument();

    // 3. Clicking solely on the + button triggers follow without opening the channel
    await user.click(screen.getByRole('button', { name: 'Follow @Kofi Beats' }));
    expect(onOpenChannel).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole('button', { name: 'Unfollow @Kofi Beats' })).toBeInTheDocument();
  });

  it('only shows Dash tip button for other creators who have tips_enabled === true', () => {
    vi.stubEnv('VITE_MONETIZATION_ENABLED', 'true');
    const baseVideo = makeVideo({
      uploader_id: 'creator-99',
      uploader: { id: 'creator-99', display_name: 'Kofi Beats', avatar_url: null, tips_enabled: false },
    });

    const { rerender } = render(
      <VideoCard
        video={baseVideo}
        isActive
        tier="free"
        currentUserId="viewer-1"
        onRequireAuth={vi.fn()}
      />
    );
    expect(screen.queryByRole('button', { name: /Dash @/i })).not.toBeInTheDocument();

    // Own video with tips_enabled: true must still hide Dash
    rerender(
      <VideoCard
        video={{ ...baseVideo, uploader: { ...baseVideo.uploader!, tips_enabled: true } }}
        isActive
        tier="free"
        currentUserId="creator-99"
        onRequireAuth={vi.fn()}
      />
    );
    expect(screen.queryByRole('button', { name: /Dash @/i })).not.toBeInTheDocument();

    // Other creator with tips_enabled: true shows Dash
    rerender(
      <VideoCard
        video={{ ...baseVideo, uploader: { ...baseVideo.uploader!, tips_enabled: true } }}
        isActive
        tier="free"
        currentUserId="viewer-1"
        onRequireAuth={vi.fn()}
      />
    );
    expect(screen.getByRole('button', { name: 'Dash @Kofi Beats' })).toBeInTheDocument();
  });
});
