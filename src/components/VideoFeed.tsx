import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Keyboard } from 'lucide-react';
import { AdContainer } from '@/components/AdContainer';
import type { CreatorPreview } from '@/components/CreatorChannelScreen';
import { TopBar } from '@/components/TopBar';
import { VideoCard } from '@/components/VideoCard';
import type { PlayerSlotState } from '@/components/VideoPlayer';
import { useAdFrequency } from '@/hooks/useAdFrequency';
import { useFeedKeyboardShortcuts } from '@/hooks/useFeedKeyboardShortcuts';
import { useModalOpen } from '@/hooks/useModalNavigation';
import type { FeedMode } from '@/hooks/useVideos';
import type { RequireAuth } from '@/lib/authIntent';
import { feedActions } from '@/lib/feedActions';
import type { FeedSignalType } from '@/services/feedRanker';
import type { FeedItem, UserTier, Video } from '@/types';
import { useContainerHeight } from './feed/useContainerHeight';
import { useFeedDwellTracking } from './feed/useFeedDwellTracking';
import { useFeedScrollLock } from './feed/useFeedScrollLock';

interface VideoFeedProps {
  videos: Video[];
  tier: UserTier;
  currentUserId?: string | null;
  hasMore: boolean;
  loadingMore: boolean;
  loadingVideo?: boolean;
  onLoadMore: () => void;
  onUpgrade: () => void;
  onRequireAuth: RequireAuth;
  onSearch: () => void;
  onBack?: () => void;
  backLabel?: string;
  onActiveVideoChange?: (videoId: string) => void;
  onOpenChannel?: (creator: CreatorPreview) => void;
  onOpenSound?: (audioTrackId: string, audioTitle: string) => void;
  onOpenTag?: (tag: string) => void;
  onNotInterested?: (video: Video) => void;
  onBlockCreator?: (video: Video) => void;
  feedMode?: FeedMode;
  onFeedModeChange?: (mode: FeedMode) => void;
  onAdLockChange?: (locked: boolean) => void;
  onFeedSignal?: (video: Video, signal: FeedSignalType, activeVideoIndex?: number) => void;
  initialVideoId?: string | null;
  shareOrigin?: string;
}

/** Fullscreen snap-scrolling video feed with dynamic ad placement, virtualization, and keyboard navigation. */
export function VideoFeed({
  videos,
  tier,
  currentUserId,
  hasMore,
  loadingMore,
  loadingVideo = false,
  onLoadMore,
  onUpgrade,
  onRequireAuth,
  onSearch,
  onBack,
  backLabel,
  onActiveVideoChange,
  onOpenChannel,
  onOpenSound,
  onOpenTag,
  onNotInterested,
  onBlockCreator,
  feedMode,
  onFeedModeChange,
  onAdLockChange,
  onFeedSignal,
  initialVideoId,
  shareOrigin,
}: VideoFeedProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [adLocked, setAdLocked] = useState(false);
  const modalOpen = useModalOpen();
  const { shouldShowAd } = useAdFrequency(tier);

  const feedItems: FeedItem[] = useMemo(() => {
    const items: FeedItem[] = [];
    let videoCount = 0;
    for (const video of videos) {
      if (shouldShowAd(videoCount)) {
        items.push({ type: 'ad', id: `ad-${videoCount}` });
      }
      items.push({ type: 'video', id: video.id, video });
      videoCount++;
    }
    return items;
  }, [videos, shouldShowAd]);

  const [activeIndex, setActiveIndex] = useState(() => Math.max(0,
    feedItems.findIndex((item) => item.type === 'video' && item.id === initialVideoId)
  ));
  const restoredVideoId = useRef<string | null>(null);
  const prevFeedModeRef = useRef<FeedMode | undefined>(feedMode);
  const containerHeight = useContainerHeight(scrollRef);

  const virtualizer = useVirtualizer({
    count: feedItems.length,
    getScrollElement: () => scrollRef.current,
    getItemKey: (index) => feedItems[index]?.id ?? index,
    estimateSize: () => containerHeight,
    initialOffset: activeIndex * containerHeight,
    initialRect: { width: window.innerWidth, height: containerHeight },
    overscan: 2, // Stable snap anchors: 2 above, active, 2 below
    gap: 0,
  });

  useEffect(() => {
    if (prevFeedModeRef.current !== feedMode) {
      prevFeedModeRef.current = feedMode;
      restoredVideoId.current = null;
      setActiveIndex(0);
      if (scrollRef.current) {
        scrollRef.current.scrollTop = 0;
      }
    }
  }, [feedMode]);

  useEffect(() => {
    virtualizer.measure();
  }, [containerHeight, virtualizer]);

  useEffect(() => {
    if (feedItems.length > 0 && activeIndex >= feedItems.length) {
      setActiveIndex(feedItems.length - 1);
    }
  }, [feedItems.length, activeIndex]);

  useEffect(() => {
    if (!initialVideoId || restoredVideoId.current === initialVideoId || !containerHeight) return;
    const idx = feedItems.findIndex((item) => item.type === 'video' && item.video?.id === initialVideoId);
    if (idx !== -1) {
      // Wait for the virtual rows to commit before browser scroll snapping chooses an anchor.
      const frame = requestAnimationFrame(() => {
        virtualizer.scrollToIndex(idx, { align: 'start' });
        restoredVideoId.current = initialVideoId;
        setActiveIndex(idx);
        onActiveVideoChange?.(initialVideoId);
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [initialVideoId, feedItems, virtualizer, containerHeight, onActiveVideoChange]);

  useEffect(() => {
    const active = feedItems[activeIndex];
    if (active?.type !== 'video') return;
    if (initialVideoId && restoredVideoId.current !== initialVideoId) return;
    onActiveVideoChange?.(active.id);
  }, [activeIndex, feedItems, initialVideoId, onActiveVideoChange]);

  // Keep active video index aligned with scroll container without premature mid-swipe flip
  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el || adLocked) return;

    const itemHeight = containerHeight || el.clientHeight || window.innerHeight;
    const computedIndex = Math.min(
      feedItems.length - 1,
      Math.max(0, Math.round(el.scrollTop / itemHeight))
    );

    // If the scroll container is physically resting at a snap point (within 4px), update immediately
    const isAligned = Math.abs(el.scrollTop - computedIndex * itemHeight) <= 4;
    if (isAligned && computedIndex !== activeIndex) {
      setActiveIndex(computedIndex);
    }

    if (!hasMore || loadingMore) return;
    const nearBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - itemHeight * 2;
    if (nearBottom) onLoadMore();
  }, [hasMore, loadingMore, onLoadMore, adLocked, feedItems.length, activeIndex, containerHeight]);

  // Handle momentum scroll end (both native scrollend and settling fallback debounce)
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    let timeoutId: number | null = null;

    const onScrollEnd = () => {
      const itemHeight = containerHeight || el.clientHeight || window.innerHeight;
      const computedIndex = Math.min(
        feedItems.length - 1,
        Math.max(0, Math.round(el.scrollTop / itemHeight))
      );
      setActiveIndex(computedIndex);
    };

    const handleScrollDebounce = () => {
      if (timeoutId) window.clearTimeout(timeoutId);
      timeoutId = window.setTimeout(onScrollEnd, 90);
    };

    el.addEventListener('scroll', handleScrollDebounce, { passive: true });
    el.addEventListener('scrollend', onScrollEnd, { passive: true });

    return () => {
      if (timeoutId) window.clearTimeout(timeoutId);
      el.removeEventListener('scroll', handleScrollDebounce);
      el.removeEventListener('scrollend', onScrollEnd);
    };
  }, [containerHeight, feedItems.length]);

  const scrollToNext = useCallback(() => {
    if (activeIndex + 1 < feedItems.length) {
      const el = scrollRef.current;
      if (el) {
        el.scrollTo({ top: (activeIndex + 1) * containerHeight, behavior: 'smooth' });
      } else {
        virtualizer.scrollToIndex(activeIndex + 1, { align: 'start', behavior: 'smooth' });
      }
    }
  }, [virtualizer, activeIndex, feedItems.length, containerHeight]);

  const scrollToPrev = useCallback(() => {
    if (activeIndex > 0) {
      const el = scrollRef.current;
      if (el) {
        el.scrollTo({ top: (activeIndex - 1) * containerHeight, behavior: 'smooth' });
      } else {
        virtualizer.scrollToIndex(activeIndex - 1, { align: 'start', behavior: 'smooth' });
      }
    }
  }, [virtualizer, activeIndex, containerHeight]);

  useFeedKeyboardShortcuts(feedItems.length > 0 && !adLocked);

  useEffect(() => {
    const offs = [
      feedActions.on('next', scrollToNext),
      feedActions.on('prev', scrollToPrev),
    ];
    return () => offs.forEach((off) => off());
  }, [scrollToNext, scrollToPrev]);

  const [hintVisible, setHintVisible] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setHintVisible(false), 8000);
    return () => clearTimeout(timer);
  }, []);

  useFeedScrollLock(scrollRef, adLocked || modalOpen);

  const dwellTracking = useFeedDwellTracking({
    activeIndex,
    feedItems,
    videos,
    adLocked,
    scrollRef,
    onAdLockChange,
    onFeedSignal,
    setAdLocked,
  });

  const handleFeedSignal = useCallback(
    (video: Video, signal: FeedSignalType) => {
      dwellTracking?.recordInteractionSignal(video, signal);
      if (!onFeedSignal) return;
      const vIdx = videos.findIndex((v) => v.id === video.id);
      onFeedSignal(video, signal, vIdx >= 0 ? vIdx : undefined);
    },
    [onFeedSignal, videos, dwellTracking]
  );

  if (feedItems.length === 0) {
    const isFollowingEmpty = !loadingVideo && !onBack && feedMode === 'following';
    return (
      <div className="relative flex h-full items-center justify-center bg-black px-6">
        <TopBar
          tier={tier}
          onUpgrade={onUpgrade}
          onSearch={onSearch}
          onBack={onBack}
          backLabel={backLabel}
          feedMode={feedMode}
          onFeedModeChange={onFeedModeChange}
        />
        <div className="max-w-xs text-center">
          <p role={loadingVideo ? 'status' : undefined} className="text-lg font-semibold text-white/80">
            {loadingVideo
              ? 'Loading video…'
              : onBack
              ? 'Video unavailable'
              : isFollowingEmpty
              ? 'No reels from followed creators yet'
              : 'No videos yet'}
          </p>
          {!loadingVideo && (
            <p className="mt-1 text-sm text-white/50">
              {onBack
                ? 'Go back to keep browsing'
                : isFollowingEmpty
                ? 'Follow creators you like and their latest reels will show up here.'
                : 'Check back soon for fresh content'}
            </p>
          )}
          {isFollowingEmpty && onFeedModeChange && (
            <button
              type="button"
              onClick={() => onFeedModeChange('for_you')}
              className="mt-5 rounded-full bg-accent px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-accent-hover"
            >
              Back to For You
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full bg-black">
      <TopBar
        tier={tier}
        onUpgrade={onUpgrade}
        onSearch={onSearch}
        onBack={onBack}
        backLabel={backLabel}
        feedMode={feedMode}
        onFeedModeChange={onFeedModeChange}
        disabled={adLocked}
        hideUpgrade={feedItems[activeIndex]?.type === 'ad'}
      />
      {hintVisible && !adLocked && (
        <div className="desktop-hint absolute left-1/2 top-16 z-40 -translate-x-1/2">
          <div
            className="flex items-center gap-2 rounded-full bg-black/85 px-4 py-2 backdrop-blur-sm"
            style={{ animation: 'fadeInDown 0.3s ease-out' }}
          >
            <Keyboard className="h-4 w-4 text-white/60" />
            <span className="text-xs text-white/80">
              Use ↑ ↓ to browse, Space to pause, L to like
            </span>
          </div>
        </div>
      )}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="feed-scroll-container h-full snap-y snap-mandatory overflow-y-auto overscroll-y-contain"
        style={{
          scrollbarWidth: 'none',
          touchAction: adLocked ? 'none' : 'pan-y',
        }}
      >
        <div
          style={{
            height: `${virtualizer.getTotalSize()}px`,
            width: '100%',
            position: 'relative',
          }}
        >
          {virtualizer.getVirtualItems().map((virtualItem) => {
            const item = feedItems[virtualItem.index];
            if (!item) return null;

            const isItemActive = virtualItem.index === activeIndex;

            let slotState: PlayerSlotState = 'idle';
            if (virtualItem.index === activeIndex) {
              slotState = 'active';
            } else if (virtualItem.index === activeIndex + 1) {
              slotState = 'prefetch';
            } else if (virtualItem.index === activeIndex - 1) {
              slotState = 'paused';
            }

            return (
              <div
                key={item.id}
                data-index={virtualItem.index}
                data-video-id={item.video?.id}
                data-active={isItemActive}
                className="feed-card-slide absolute left-0 top-0 w-full snap-start snap-always"
                style={{
                  height: `${containerHeight}px`,
                  transform: `translate3d(0, ${virtualItem.index * containerHeight}px, 0)`,
                  scrollSnapStop: 'always',
                }}
              >
                <div className="relative h-full w-full overflow-hidden bg-black">
                  {item.type === 'ad' ? (
                    <AdContainer
                      key={item.id}
                      tier={tier}
                      onNext={scrollToNext}
                      onUpgrade={onUpgrade}
                      onLockChange={(locked) => {
                        if (isItemActive) {
                          setAdLocked(locked);
                          onAdLockChange?.(locked);
                        }
                      }}
                    />
                  ) : item.video ? (
                    <VideoCard
                      key={item.video.id}
                      video={item.video}
                      isActive={isItemActive}
                      slotState={slotState}
                      tier={tier}
                      currentUserId={currentUserId}
                      onRequireAuth={onRequireAuth}
                      onOpenChannel={onOpenChannel}
                      onOpenSound={onOpenSound}
                      onOpenTag={onOpenTag}
                      onNotInterested={onNotInterested}
                      onBlockCreator={onBlockCreator}
                      onFeedSignal={handleFeedSignal}
                      shareUrl={shareOrigin ? new URL(`/watch/${item.video.id}`, shareOrigin).toString() : undefined}
                    />
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>

        {loadingMore && (
          <div className="flex items-center justify-center py-6">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-white" />
          </div>
        )}

        {!hasMore && feedItems.length > 0 && (
          <div className="py-6 text-center">
            <p className="text-xs text-white/30">You've seen all videos</p>
          </div>
        )}
      </div>
    </div>
  );
}
