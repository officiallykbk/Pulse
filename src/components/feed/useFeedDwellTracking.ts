import { useCallback, useEffect, useRef, type RefObject } from 'react';
import {
  classifyDwellOutcome,
  flushFeedOutcome,
  getFeedSessionId,
  type FeedSignalType,
} from '@/services/feedRanker';
import { sessionService } from '@/services/session';
import type { FeedItem, Video } from '@/types';

interface UseFeedDwellTrackingOptions {
  activeIndex: number;
  feedItems: FeedItem[];
  videos: Video[];
  adLocked: boolean;
  scrollRef: RefObject<HTMLElement | null>;
  onAdLockChange?: (locked: boolean) => void;
  onFeedSignal?: (video: Video, signal: FeedSignalType, activeVideoIndex?: number) => void;
  setAdLocked: (locked: boolean) => void;
}

interface ActiveDwellState {
  video: Video;
  videoIndex: number;
  activatedPerfMs: number;
  firstFrameMs: number | null;
  playedSeconds: number;
  lastMediaTime: number;
  mediaDuration: number;
  didComplete: boolean;
  didLike: boolean;
  didSave: boolean;
  didSend: boolean;
  flushed: boolean;
}

function nowPerf(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Tracks active card playback, first-frame render latency, 3G-aware skip vs.
 * completion thresholds, and flushes the impression outcome to `/api/feed/outcome`
 * when the swiper leaves the item.
 */
export function useFeedDwellTracking({
  activeIndex,
  feedItems,
  videos,
  adLocked,
  scrollRef,
  onAdLockChange,
  onFeedSignal,
  setAdLocked,
}: UseFeedDwellTrackingOptions) {
  const activeDwellRef = useRef<ActiveDwellState | null>(null);

  const flushDwell = useCallback(
    (dwell: ActiveDwellState | null, nextVideoIndex?: number) => {
      if (!dwell || dwell.flushed) return;
      dwell.flushed = true;

      const durationSeconds =
        dwell.mediaDuration > 0 ? dwell.mediaDuration : dwell.video.duration_seconds || 0;

      const classified = classifyDwellOutcome({
        playedSeconds: dwell.playedSeconds,
        durationSeconds,
        didComplete: dwell.didComplete,
        didLike: dwell.didLike,
        didSave: dwell.didSave,
        didSend: dwell.didSend,
      });

      if (classified.didSkip) {
        onFeedSignal?.(
          dwell.video,
          'fast_skip',
          typeof nextVideoIndex === 'number' && nextVideoIndex >= 0
            ? nextVideoIndex
            : dwell.videoIndex,
        );
      }

      if (dwell.video.served_id) {
        const isSignedIn = Boolean(sessionService.getSnapshot().user);
        const sessionId = getFeedSessionId(isSignedIn);
        void flushFeedOutcome({
          servedId: dwell.video.served_id,
          sessionId,
          firstFrameMs: dwell.firstFrameMs,
          watchedMs: Math.round(dwell.playedSeconds * 1000),
          ...classified,
        });
      }
    },
    [onFeedSignal],
  );

  const recordInteractionSignal = useCallback((video: Video, signal: FeedSignalType) => {
    const current = activeDwellRef.current;
    if (!current || current.video.id !== video.id) return;

    if (signal === 'like') current.didLike = true;
    else if (signal === 'save') current.didSave = true;
    else if (signal === 'send') current.didSend = true;
    else if (signal === 'complete') current.didComplete = true;
  }, []);

  useEffect(() => {
    const currentItem = feedItems[activeIndex];
    if (currentItem?.type !== 'ad' && adLocked) {
      setAdLocked(false);
      onAdLockChange?.(false);
    }

    const prev = activeDwellRef.current;
    const currentVideo = currentItem?.type === 'video' ? currentItem.video ?? null : null;
    const currentVideoIndex = currentVideo
      ? videos.findIndex((v) => v.id === currentVideo.id)
      : -1;

    if (prev && (!currentVideo || prev.video.id !== currentVideo.id)) {
      flushDwell(prev, currentVideoIndex);
      activeDwellRef.current = null;
    }

    if (!currentVideo) {
      return;
    }

    const dwell: ActiveDwellState =
      activeDwellRef.current && activeDwellRef.current.video.id === currentVideo.id
        ? activeDwellRef.current
        : {
            video: currentVideo,
            videoIndex: currentVideoIndex,
            activatedPerfMs: nowPerf(),
            firstFrameMs: null,
            playedSeconds: 0,
            lastMediaTime: 0,
            mediaDuration: currentVideo.duration_seconds || 0,
            didComplete: false,
            didLike: false,
            didSave: false,
            didSend: false,
            flushed: false,
          };

    activeDwellRef.current = dwell;

    if (currentVideo.media_type === 'carousel') {
      const slideCount = Array.isArray(currentVideo.carousel_images) ? currentVideo.carousel_images.length : 1;
      const expectedSec = Math.max(4, Math.min(12, slideCount * 2));
      dwell.mediaDuration = expectedSec;
      if (dwell.firstFrameMs === null) {
        dwell.firstFrameMs = 0;
      }
      const tick = window.setInterval(() => {
        dwell.playedSeconds += 1;
        if (dwell.playedSeconds >= expectedSec) {
          dwell.didComplete = true;
        }
      }, 1000);
      return () => window.clearInterval(tick);
    }

    const videoEl = scrollRef.current?.querySelector(
      `[data-index="${activeIndex}"] video`,
    ) as HTMLVideoElement | null;

    if (!videoEl) {
      return;
    }

    dwell.lastMediaTime = videoEl.currentTime || 0;
    if (videoEl.duration > 0 && Number.isFinite(videoEl.duration)) {
      dwell.mediaDuration = videoEl.duration;
    }
    if (dwell.firstFrameMs === null && videoEl.readyState >= 2 && !videoEl.paused) {
      dwell.firstFrameMs = 0;
    }

    const markFirstFrame = () => {
      if (dwell.firstFrameMs === null && videoEl.readyState >= 2) {
        dwell.firstFrameMs = Math.max(0, Math.round(nowPerf() - dwell.activatedPerfMs));
      }
      if (videoEl.duration > 0 && Number.isFinite(videoEl.duration)) {
        dwell.mediaDuration = videoEl.duration;
      }
    };

    const onTimeUpdate = () => {
      markFirstFrame();
      const cur = videoEl.currentTime || 0;
      const dur =
        videoEl.duration > 0 && Number.isFinite(videoEl.duration)
          ? videoEl.duration
          : dwell.mediaDuration;

      if (dur > 0) {
        dwell.mediaDuration = dur;
      }

      // Do not count seek/scrub jumps toward playback completion or skip signals
      if (videoEl.seeking || videoEl.dataset.scrubbing === 'true') {
        dwell.lastMediaTime = cur;
        return;
      }

      const rate = Math.max(0.25, videoEl.playbackRate || 1);
      const maxDelta = 2.5 * rate;
      const delta = cur - dwell.lastMediaTime;
      if (delta > 0 && delta <= maxDelta) {
        dwell.playedSeconds += delta / rate;
      } else if (dwell.lastMediaTime > 1 && cur < 1 && dur > 0) {
        // Handle <video loop> wrap-around at end of short clip
        const tail = Math.max(0, dur - dwell.lastMediaTime);
        if (tail <= maxDelta) {
          dwell.playedSeconds += (tail + cur) / rate;
          dwell.didComplete = true;
        }
      }
      dwell.lastMediaTime = cur;

      if (
        dur > 0 &&
        ((cur >= dur - 0.5 && dwell.playedSeconds >= dur * 0.5) || dwell.playedSeconds >= dur * 0.95)
      ) {
        dwell.didComplete = true;
      }
    };

    const onEnded = () => {
      dwell.didComplete = true;
    };

    videoEl.addEventListener('loadeddata', markFirstFrame);
    videoEl.addEventListener('playing', markFirstFrame);
    videoEl.addEventListener('timeupdate', onTimeUpdate);
    videoEl.addEventListener('ended', onEnded);

    return () => {
      videoEl.removeEventListener('loadeddata', markFirstFrame);
      videoEl.removeEventListener('playing', markFirstFrame);
      videoEl.removeEventListener('timeupdate', onTimeUpdate);
      videoEl.removeEventListener('ended', onEnded);
    };
  }, [activeIndex, feedItems, adLocked, onAdLockChange, videos, scrollRef, setAdLocked, flushDwell]);

  // Flush outcome on tab hide or feed unmount so the final viewed card in a session is not lost
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && activeDwellRef.current) {
        flushDwell(activeDwellRef.current);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (activeDwellRef.current) {
        flushDwell(activeDwellRef.current);
      }
    };
  }, [flushDwell]);

  return { recordInteractionSignal };
}
