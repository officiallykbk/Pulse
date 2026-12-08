import { memo, useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { isPlaybackGesturesEnabled } from '@/config/features';
import { getIsMuted } from '@/hooks/useSoundState';
import { useVideoProgress } from '@/hooks/useVideoProgress';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import { useHlsSlotPlayer, type PlayerSlotState } from './player/useHlsSlotPlayer';
import { useMediaFit } from './player/useMediaFit';

export type { PlayerSlotState };

interface VideoPlayerProps {
  videoId: string;
  videoUrl: string;
  posterUrl?: string | null;
  captionsUrl?: string | null;
  playbackRate?: number;
  isActive?: boolean;
  slotState?: PlayerSlotState;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/** HLS and MP4 video player component optimized for 3-slot sliding feed virtualization. */
export const VideoPlayer = memo(function VideoPlayer({
  videoId,
  videoUrl,
  posterUrl,
  captionsUrl,
  playbackRate = 1,
  isActive = false,
  slotState: explicitSlotState,
}: VideoPlayerProps) {
  const resolvedVideoUrl = resolveMediaUrl(videoUrl);
  const resolvedPosterUrl = resolveMediaUrl(posterUrl);
  const resolvedCaptionsUrl = captionsUrl ? resolveMediaUrl(captionsUrl) : null;
  const slotState: PlayerSlotState = explicitSlotState ?? (isActive ? 'active' : 'idle');
  const gesturesEnabled = isPlaybackGesturesEnabled();

  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const scrubBarRef = useRef<HTMLDivElement>(null);
  const lastSeekCommitRef = useRef(0);
  const pendingSeekTimeRef = useRef<number | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubPct, setScrubPct] = useState(0);
  const [scrubTime, setScrubTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
  const [captionTrackSrc, setCaptionTrackSrc] = useState<string | null>(() =>
    isJsdom ? resolvedCaptionsUrl : null
  );

  useVideoProgress(videoId, videoRef, slotState === 'active');
  const isMuted = getIsMuted();

  const { mediaFit, setSourceAspect } = useMediaFit({
    containerRef,
    videoUrl: resolvedVideoUrl,
  });

  const {
    isLoaded,
    error,
    paused,
    progress,
    togglePause,
  } = useHlsSlotPlayer({
    videoRef,
    slotState,
    resolvedVideoUrl,
    isMuted,
  });

  // Keep playbackRate strictly synced and reset to 1x whenever leaving active slot
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = slotState === 'active' ? playbackRate : 1;
  }, [playbackRate, slotState]);

  useEffect(() => {
    if (!resolvedCaptionsUrl) {
      setCaptionTrackSrc(null);
      return;
    }
    if (isJsdom) {
      setCaptionTrackSrc(resolvedCaptionsUrl);
      return;
    }
    try {
      const parsed = new URL(resolvedCaptionsUrl, window.location.href);
      if (parsed.origin === window.location.origin || resolvedCaptionsUrl.startsWith('blob:')) {
        setCaptionTrackSrc(resolvedCaptionsUrl);
        return;
      }
    } catch {
      setCaptionTrackSrc(resolvedCaptionsUrl);
      return;
    }

    let active = true;
    let objectUrl: string | null = null;
    const controller = new AbortController();

    void fetch(resolvedCaptionsUrl, { signal: controller.signal })
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error('Captions unavailable'))))
      .then((text) => {
        if (!active || typeof URL.createObjectURL !== 'function') return;
        objectUrl = URL.createObjectURL(new Blob([text], { type: 'text/vtt' }));
        setCaptionTrackSrc(objectUrl);
      })
      .catch(() => {
        if (active) setCaptionTrackSrc(null);
      });

    return () => {
      active = false;
      controller.abort();
      if (objectUrl && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [resolvedCaptionsUrl, isJsdom]);

  useEffect(() => {
    if (slotState !== 'active' && scrubbing) {
      setScrubbing(false);
      pendingSeekTimeRef.current = null;
      if (videoRef.current) {
        delete videoRef.current.dataset.scrubbing;
      }
    }
  }, [slotState, scrubbing]);

  const seekFromClientX = (clientX: number, commitImmediately = false) => {
    const bar = scrubBarRef.current;
    const video = videoRef.current;
    if (!bar || !video) return;
    const rect = bar.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const mediaDur = video.duration > 0 && Number.isFinite(video.duration) ? video.duration : duration;
    setScrubPct(ratio * 100);
    if (mediaDur > 0) {
      const targetTime = ratio * mediaDur;
      setScrubTime(targetTime);
      const now = Date.now();
      if (commitImmediately || now - lastSeekCommitRef.current >= 120) {
        video.currentTime = targetTime;
        lastSeekCommitRef.current = now;
        pendingSeekTimeRef.current = null;
      } else {
        pendingSeekTimeRef.current = targetTime;
      }
    }
  };

  const handleScrubPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!gesturesEnabled) return;
    e.stopPropagation();
    const video = videoRef.current;
    if (video) {
      video.dataset.scrubbing = 'true';
    }
    if (typeof e.currentTarget.setPointerCapture === 'function') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore in jsdom or unsupported pointer environments
      }
    }
    setScrubbing(true);
    seekFromClientX(e.clientX, true);
  };

  const handleScrubPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbing) return;
    e.stopPropagation();
    seekFromClientX(e.clientX, false);
  };

  const handleScrubPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbing) return;
    e.stopPropagation();
    const video = videoRef.current;
    if (video && pendingSeekTimeRef.current !== null) {
      video.currentTime = pendingSeekTimeRef.current;
      pendingSeekTimeRef.current = null;
    }
    setScrubbing(false);
    if (video) {
      delete video.dataset.scrubbing;
    }
  };

  if (error) {
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-black">
        <p className="text-sm text-white/60">Video unavailable</p>
      </div>
    );
  }

  const displayedProgress = scrubbing ? scrubPct : progress;

  return (
    <div ref={containerRef} className="absolute inset-0 overflow-hidden bg-black" data-media-fit={mediaFit}>
      {mediaFit === 'contain' && resolvedPosterUrl && (
        <div
          aria-hidden="true"
          className="absolute -inset-6 scale-110 bg-cover bg-center opacity-35 blur-2xl"
          style={{ backgroundImage: `url(${resolvedPosterUrl})` }}
        />
      )}
      {mediaFit === 'contain' && <div aria-hidden="true" className="absolute inset-0 bg-black/35" />}
      {!isLoaded && slotState !== 'idle' && (
        <div className="absolute inset-0 z-10 flex items-center justify-center">
          <div className="h-10 w-10 animate-spin rounded-full border-2 border-white/20 border-t-white" />
        </div>
      )}

      <video
        ref={videoRef}
        className={`relative h-full w-full ${mediaFit === 'cover' ? 'object-cover' : 'object-contain'}`}
        playsInline
        loop
        preload={slotState === 'idle' ? 'none' : 'auto'}
        poster={resolvedPosterUrl ?? undefined}
        onClick={togglePause}
        onLoadedMetadata={(event) => {
          const media = event.currentTarget;
          if (media.videoWidth > 0 && media.videoHeight > 0) {
            setSourceAspect(media.videoWidth / media.videoHeight);
          }
          if (media.duration > 0 && Number.isFinite(media.duration)) {
            setDuration(media.duration);
          }
        }}
      >
        {captionTrackSrc && (
          <track kind="captions" src={captionTrackSrc} srcLang="en" label="Captions" default />
        )}
      </video>

      {paused && isLoaded && slotState === 'active' && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-black/40 backdrop-blur-sm">
            <Play className="h-8 w-8 fill-white text-white" />
          </div>
        </div>
      )}

      {slotState === 'active' && playbackRate > 1 && (
        <div
          data-testid="speed-indicator"
          className="pointer-events-none absolute left-1/2 top-20 z-30 -translate-x-1/2 rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-white backdrop-blur-sm"
        >
          {playbackRate}x
        </div>
      )}

      {slotState === 'active' && (
        <div
          ref={scrubBarRef}
          data-testid="video-progress"
          role={gesturesEnabled ? 'slider' : undefined}
          aria-label={gesturesEnabled ? 'Seek video' : undefined}
          aria-valuemin={gesturesEnabled ? 0 : undefined}
          aria-valuemax={gesturesEnabled ? 100 : undefined}
          aria-valuenow={gesturesEnabled ? Math.round(displayedProgress) : undefined}
          onPointerDown={handleScrubPointerDown}
          onPointerMove={handleScrubPointerMove}
          onPointerUp={handleScrubPointerEnd}
          onPointerCancel={handleScrubPointerEnd}
          onClick={(e) => e.stopPropagation()}
          className={`video-progress absolute left-0 right-0 z-30 flex items-end ${
            gesturesEnabled ? 'h-6 cursor-pointer touch-none' : 'h-0.5'
          }`}
        >
          {scrubbing && duration > 0 && (
            <div className="pointer-events-none absolute bottom-5 left-1/2 -translate-x-1/2 rounded-md bg-black/75 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-white">
              {formatTime(scrubTime)} / {formatTime(duration)}
            </div>
          )}
          <div
            className={`w-full overflow-hidden bg-white/15 transition-[height] duration-150 ${
              scrubbing ? 'h-1.5' : 'h-0.5'
            }`}
          >
            <div
              className="h-full bg-accent transition-all duration-100 ease-out"
              style={{ width: `${displayedProgress}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
});
