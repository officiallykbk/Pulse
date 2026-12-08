import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '@/App';
import { makeVideo } from '@/test/helpers';
import type { Video } from '@/types';
import type { CreatorPreview } from '@/components/CreatorChannelScreen';

const state = vi.hoisted(() => ({
  videos: [] as Video[],
  loadVideos: vi.fn(async () => undefined),
  loadVideoById: vi.fn(async () => undefined),
  user: null as { id: string; email: string } | null,
  authLoading: false,
  refreshUserVideos: vi.fn(async () => undefined),
  signIn: vi.fn(async () => ({ error: null as string | null })),
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: state.user, tier: state.user ? 'free' : 'anonymous', loading: state.authLoading, signIn: state.signIn, signUp: state.signIn, signOut: vi.fn() }),
}));
vi.mock('@/hooks/useVideos', () => ({
  useVideos: () => ({
    videos: state.videos, initialLoading: false, loadingMore: false, hasMore: false,
    loadVideos: state.loadVideos, loadVideoById: state.loadVideoById,
    injectVideo: vi.fn(), recordFeedSignal: vi.fn(),
  }),
}));
vi.mock('@/hooks/useUserVideos', () => ({
  useUserVideos: () => ({ uploaded: [], liked: [], loading: false, refresh: state.refreshUserVideos }),
}));
vi.mock('@/components/MandatoryAgeGate', () => ({ MandatoryAgeGate: () => null }));
vi.mock('@/components/search/useVideoSearch', async () => {
  const { useState } = await import('react');
  return {
    useVideoSearch: () => {
      const [query, setQuery] = useState('');
      return { query, setQuery, results: query ? state.videos : [], loading: false, searched: Boolean(query), searchError: false, clearSearch: () => setQuery('') };
    },
  };
});
vi.mock('@/components/VideoFeed', async () => {
  const { TopBar } = await import('@/components/TopBar');
  return {
    VideoFeed: (props: {
      videos: Video[];
      initialVideoId?: string | null;
      onOpenChannel: (creator: CreatorPreview) => void;
      onSearch: () => void;
      onUpgrade: () => void;
      onBack?: () => void;
      backLabel?: string;
      onActiveVideoChange?: (id: string) => void;
    }) => (
      <div>
        <TopBar tier="anonymous" onUpgrade={props.onUpgrade} onSearch={props.onSearch} onBack={props.onBack} backLabel={props.backLabel} />
        <p>Watching {props.initialVideoId || props.videos[0]?.id}</p>
        <p>Playlist: {props.videos.map((video) => video.id).join(', ')}</p>
        <button onClick={() => props.onActiveVideoChange?.('feed-2')}>Browse to second video</button>
        <button onClick={() => props.onOpenChannel({ id: 'creator-1', display_name: 'Ama' })}>Open Ama</button>
      </div>
    ),
  };
});
vi.mock('@/components/CreatorChannelScreen', () => ({
  CreatorChannelScreen: (props: { creator: CreatorPreview; onBack: () => void; onRequireAuth: () => void; onPlayVideo: (video: Video, playlist: Video[]) => void }) => (
    <div>
      <h1>Channel {props.creator.id}</h1>
      <button onClick={props.onBack}>Go back</button>
      <button onClick={() => props.onPlayVideo(state.videos[2], [state.videos[2]])}>Play creator video</button>
      <button onClick={() => props.onRequireAuth()}>Follow creator</button>
    </div>
  ),
}));
vi.mock('@/components/UploadScreen', () => ({
  UploadScreen: (props: { onUploaded: (video: Video) => void }) => <button onClick={() => props.onUploaded(makeVideo({ id: 'new-upload', uploader_id: 'viewer', status: 'uploaded', is_active: false }))}>Finish upload</button>,
}));
vi.mock('@/components/ProfileScreen', () => ({
  ProfileScreen: () => <h1>Profile</h1>,
}));

describe('viewer navigation journeys', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
    state.user = null;
    state.authLoading = false;
    state.signIn.mockImplementation(async () => {
      state.user = { id: 'viewer', email: 'viewer@example.test' };
      return { error: null };
    });
    state.videos = [
      makeVideo({ id: 'feed-1' }),
      makeVideo({ id: 'feed-2' }),
      makeVideo({ id: 'creator-video' }),
    ];
    vi.clearAllMocks();
  });

  it('returns from a creator video through the creator channel to the original For You video', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Browse to second video' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Ama' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play creator video' }));
    expect(screen.getByText('Watching creator-video')).toBeInTheDocument();
    expect(screen.getByText('Playlist: creator-video')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Back to .*channel/i }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Channel creator-1' })).toBeVisible());
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(await screen.findByText('Watching feed-2')).toBeInTheDocument();
  });

  it('supports browser Back and Forward through the same creator journey', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Ama' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play creator video' }));
    act(() => window.history.back());
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Channel creator-1' })).toBeVisible());
    act(() => window.history.back());
    expect(await screen.findByText('Watching feed-1')).toBeVisible();
    act(() => window.history.forward());
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Channel creator-1' })).toBeVisible());
    act(() => window.history.forward());
    expect(await screen.findByText('Watching creator-video')).toBeVisible();
    expect(screen.getByText('Playlist: creator-video')).toBeVisible();
  });

  it('keeps the original search query, results, and scroll when returning from a video', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Search videos' }));
    const input = screen.getByPlaceholderText('Search videos...');
    fireEvent.change(input, { target: { value: 'Accra' } });
    const results = input.closest('.overflow-y-auto')!;
    results.scrollTop = 240;
    fireEvent.click(screen.getAllByRole('button', { name: /Test video/ })[2]);
    expect(screen.getByText('Playlist: feed-1, feed-2, creator-video')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Back to search' }));
    await waitFor(() => expect(screen.getByPlaceholderText('Search videos...')).toBeVisible());
    expect(input).toHaveValue('Accra');
    expect(results.scrollTop).toBe(240);
    expect(screen.getAllByRole('button', { name: /Test video/ })).toHaveLength(3);
  });

  it('opens a shared channel and provides a route back to For You', async () => {
    window.history.replaceState(null, '', '/?channel=creator-1');
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Channel creator-1' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(await screen.findByText('Watching feed-1')).toBeVisible();
  });

  it('returns directly to the original For You position through the Feed shortcut', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Browse to second video' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Ama' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play creator video' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Feed' })[0]);
    expect(await screen.findByText('Watching feed-2')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Back to .*channel/i })).not.toBeInTheDocument();
  });

  it('reuses the parent channel when tapping its name in a creator video', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Ama' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play creator video' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Ama' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Channel creator-1' })).toBeVisible());
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(await screen.findByText('Watching feed-1')).toBeVisible();
  });

  it('dismisses sign-in with browser Back before leaving the creator channel', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Ama' }));
    fireEvent.click(screen.getByRole('button', { name: 'Follow creator' }));
    expect(screen.getByPlaceholderText('you@example.com')).toBeVisible();
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByPlaceholderText('you@example.com')).not.toBeInTheDocument());
    expect(screen.getByRole('heading', { name: 'Channel creator-1' })).toBeVisible();
  });

  it('continues to Pro after the sign-in that Go Pro requested', async () => {
    vi.stubEnv('VITE_MONETIZATION_ENABLED', 'true');
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Go Pro' }));
    fireEvent.change(screen.getByPlaceholderText('you@example.com'), { target: { value: 'viewer@example.test' } });
    fireEvent.change(screen.getByPlaceholderText('Min 6 characters'), { target: { value: 'example-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));
    expect(await screen.findByRole('heading', { name: 'Go Pro' })).toBeVisible();
  });

  it('opens My Videos after upload completion instead of returning to For You', async () => {
    state.user = { id: 'viewer', email: 'viewer@example.test' };
    render(<App />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Upload' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Finish upload' }));
    expect(await screen.findByRole('heading', { name: 'Profile' })).toBeVisible();
    expect(state.refreshUserVideos).toHaveBeenCalled();
  });

  it('keeps the current journey during sign-in and ignores a response after the viewer cancels', async () => {
    vi.stubEnv('VITE_MONETIZATION_ENABLED', 'true');
    let finish!: (result: { error: string | null }) => void;
    state.signIn.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const { rerender } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Browse to second video' }));
    fireEvent.click(screen.getByRole('button', { name: 'Go Pro' }));
    fireEvent.change(screen.getByPlaceholderText('you@example.com'), { target: { value: 'viewer@example.test' } });
    fireEvent.change(screen.getByPlaceholderText('Min 6 characters'), { target: { value: 'example-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));
    state.authLoading = true;
    rerender(<App />);
    expect(screen.getByText('Please wait...')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Close sign-in' }));
    await act(async () => {
      state.authLoading = false;
      state.user = { id: 'viewer', email: 'viewer@example.test' };
      finish({ error: null });
    });
    rerender(<App />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(window.history.state.pulseModals).toEqual([]));
    fireEvent.click(screen.getByRole('button', { name: 'Open Ama' }));
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(await screen.findByText('Watching feed-2')).toBeVisible();
  });
});
