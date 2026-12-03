import { useEffect, useRef, useState, type RefObject } from 'react';
import Hls from 'hls.js';
import { feedActions } from '@/lib/feedActions';
import { loadAppSettings } from '@/lib/settings';

export type PlayerSlotState = 'active' | 'prefetch' | 'paused' | 'idle';

interface UseHlsSlotPlayerOptions {
  videoRef: RefObject<HTMLVideoElement | null>;
  slotState: PlayerSlotState;
  resolvedVideoUrl: string;
  isMuted: boolean;
}

/** Manages media playback lifecycle across the 3-slot sliding window engine with HLS.js. */
export function useHlsSlotPlayer({
  videoRef,
  slotState,
  resolvedVideoUrl,
  isMuted,
}: UseHlsSlotPlayerOptions) {
  const hlsRef = useRef<Hls | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState(0);

  // Sync mute state
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = isMuted;
  }, [isMuted, videoRef]);

  // Manage HLS / Media attachment across sliding window states
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    // Slot: IDLE -> Complete teardown & memory release
    if (slotState === 'idle') {
      video.pause();
      video.removeAttribute('src');
      video.load();
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      setIsLoaded(false);
      setProgress(0);
      return;
    }

    // Slot: PAUSED -> Keep current frame rendered, stop loading new fragments
    if (slotState === 'paused') {
      video.pause();
      if (hlsRef.current) {
        hlsRef.current.stopLoad();
      }
      return;
    }

    // Slot: PREFETCH -> Initialize buffer with 2s chunk at lowest level, keep paused
    if (slotState === 'prefetch') {
      setError(false);
      if (resolvedVideoUrl.includes('.m3u8') && Hls.isSupported()) {
        if (!hlsRef.current) {
          const hls = new Hls({
            maxBufferLength: 2,
            maxMaxBufferLength: 4,
            startLevel: 0,
            autoStartLoad: true,
            capLevelToPlayerSize: true,
          });
          hlsRef.current = hls;
          hls.loadSource(resolvedVideoUrl);
          hls.attachMedia(video);
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            setIsLoaded(true);
            video.muted = true;
            video.pause();
          });
          hls.on(Hls.Events.ERROR, (_e, data) => {
            if (data.fatal) setError(true);
          });
        }
      } else {
        video.preload = 'auto';
        if (video.src !== resolvedVideoUrl) {
          video.src = resolvedVideoUrl;
        }
        video.muted = true;
        video.pause();
      }
      return;
    }

    // Slot: ACTIVE -> Play immediately, upgrade buffer if needed
    if (slotState === 'active') {
      setError(false);
      const appSettings = loadAppSettings();
      if (resolvedVideoUrl.includes('.m3u8') && Hls.isSupported()) {
        if (!hlsRef.current) {
          const hls = new Hls({
            maxBufferLength: appSettings.dataSaver ? 2 : 8,
            maxMaxBufferLength: appSettings.dataSaver ? 4 : 15,
            capLevelToPlayerSize: true,
            startLevel: appSettings.dataSaver ? 0 : -1,
          });
          hls.autoLevelCapping = appSettings.dataSaver ? 0 : -1;
          hlsRef.current = hls;
          hls.loadSource(resolvedVideoUrl);
          hls.attachMedia(video);
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            setIsLoaded(true);
            video.muted = isMuted;
            if (appSettings.autoplay) {
              video.play().catch(() => {});
            } else {
              setPaused(true);
            }
          });
          hls.on(Hls.Events.ERROR, (_e, data) => {
            if (data.fatal) setError(true);
          });
        } else {
          // Resuming from prefetch or paused
          hlsRef.current.startLoad();
          video.muted = isMuted;
          if (appSettings.autoplay) {
            video.play().catch(() => {});
          } else {
            setPaused(true);
          }
          setIsLoaded(true);
        }
      } else {
        if (video.src !== resolvedVideoUrl) {
          video.src = resolvedVideoUrl;
          video.onloadeddata = () => {
            setIsLoaded(true);
            video.muted = isMuted;
            if (appSettings.autoplay) {
              video.play()?.catch(() => {});
            } else {
              setPaused(true);
            }
          };
          video.onerror = () => setError(true);
        } else {
          video.muted = isMuted;
          if (appSettings.autoplay) {
            video.play()?.catch(() => {});
          } else {
            setPaused(true);
          }
          setIsLoaded(true);
        }
      }
    }

    return () => {
      if (hlsRef.current && (slotState as string) === 'idle') {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [slotState, resolvedVideoUrl, isMuted, videoRef]);

  // Handle play/pause, timeupdate, and progress for active player
  useEffect(() => {
    const video = videoRef.current;
    if (!video || slotState !== 'active') return;

    const onTimeUpdate = () => {
      if (video.duration > 0) {
        setProgress((video.currentTime / video.duration) * 100);
      }
    };
    const onPlay = () => setPaused(false);
    const onPause = () => setPaused(true);

    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);

    return () => {
      video.removeEventListener('timeupdate', onTimeUpdate);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
    };
  }, [slotState, isLoaded, videoRef]);

  // Feed play-pause bus listener
  useEffect(() => {
    if (slotState !== 'active') return;
    return feedActions.on('play-pause', () => {
      const video = videoRef.current;
      if (!video) return;
      if (video.paused) {
        video.play().catch(() => {});
      } else {
        video.pause();
      }
    });
  }, [slotState, videoRef]);

  const togglePause = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  };

  return {
    isLoaded,
    error,
    paused,
    progress,
    togglePause,
  };
}
