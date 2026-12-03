import { memo, useRef } from 'react';
import { Play } from 'lucide-react';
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
  isActive?: boolean;
  slotState?: PlayerSlotState;
}

/** HLS and MP4 video player component optimized for 3-slot sliding feed virtualization. */
export const VideoPlayer = memo(function VideoPlayer({
  videoId,
  videoUrl,
  posterUrl,
  isActive = false,
  slotState: explicitSlotState,
}: VideoPlayerProps) {
  const resolvedVideoUrl = resolveMediaUrl(videoUrl);
  const resolvedPosterUrl = resolveMediaUrl(posterUrl);
  const slotState: PlayerSlotState = explicitSlotState ?? (isActive ? 'active' : 'idle');

  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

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

  if (error) {
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-black">
        <p className="text-sm text-white/60">Video unavailable</p>
      </div>
    );
  }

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
        }}
      />

      {paused && isLoaded && slotState === 'active' && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-black/40 backdrop-blur-sm">
            <Play className="h-8 w-8 fill-white text-white" />
          </div>
        </div>
      )}

      {slotState === 'active' && (
        <div data-testid="video-progress" className="video-progress absolute left-0 right-0 z-20 h-0.5 bg-white/15">
          <div
            className="h-full bg-accent transition-all duration-200 ease-out"
            style={{ width: `${progress}%` }}
          />
        </div>
      )}
    </div>
  );
});
