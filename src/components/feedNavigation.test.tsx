import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { VideoFeed } from './VideoFeed';
import { makeVideo } from '@/test/helpers';

const state = vi.hoisted(() => ({ scrollToIndex: vi.fn(), measure: vi.fn() }));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: () => ({ scrollToIndex: state.scrollToIndex, measure: state.measure, getTotalSize: () => 3000, getVirtualItems: () => [] }),
}));
vi.mock('@/components/feed/useContainerHeight', () => ({ useContainerHeight: () => 1000 }));
vi.mock('@/components/feed/useFeedDwellTracking', () => ({ useFeedDwellTracking: () => {} }));

describe('feed navigation continuity', () => {
  beforeEach(() => vi.clearAllMocks());

  it('restores the requested video once without jumping back when pagination adds videos', async () => {
    const videos = [makeVideo({ id: 'first' }), makeVideo({ id: 'second' }), makeVideo({ id: 'third' })];
    const onActiveVideoChange = vi.fn();
    const props = { videos, tier: 'pro' as const, hasMore: false, loadingMore: false, onLoadMore: vi.fn(), onUpgrade: vi.fn(), onRequireAuth: vi.fn(), onSearch: vi.fn(), initialVideoId: 'second', onActiveVideoChange };
    const { container, rerender } = render(<VideoFeed {...props} />);
    await waitFor(() => expect(state.scrollToIndex).toHaveBeenCalledWith(1, { align: 'start' }));
    await waitFor(() => expect(onActiveVideoChange).toHaveBeenLastCalledWith('second'));
    fireEvent.scroll(container.querySelector('.feed-scroll-container')!, { target: { scrollTop: 2000 } });
    await waitFor(() => expect(onActiveVideoChange).toHaveBeenLastCalledWith('third'));

    rerender(<VideoFeed {...props} videos={[...videos, makeVideo({ id: 'fourth' })]} />);
    expect(state.scrollToIndex).toHaveBeenCalledTimes(1);
    expect(onActiveVideoChange).toHaveBeenLastCalledWith('third');
  });

  it('provides Back and Search even when a linked video is unavailable', () => {
    const onBack = vi.fn();
    render(<VideoFeed videos={[]} tier="anonymous" hasMore={false} loadingMore={false} onLoadMore={vi.fn()} onUpgrade={vi.fn()}
      onRequireAuth={vi.fn()} onSearch={vi.fn()} onBack={onBack} backLabel="Back to channel" />);
    fireEvent.click(screen.getByRole('button', { name: 'Back to channel' }));
    expect(onBack).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Search videos' })).toBeInTheDocument();
  });
});
