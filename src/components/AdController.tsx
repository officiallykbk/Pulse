import { useRef, useState } from 'react';
import type { AdNetworkId } from '@/services/adMediation';
import type { UserTier } from '@/types';
import { AdBottomControls } from './ad/AdBottomControls';
import { AdTopBanner } from './ad/AdTopBanner';
import { useVastAdSession, type AdStatus } from './ad/useVastAdSession';

export interface AdControllerProps {
  tier: UserTier;
  onNext: () => void;
  onUpgrade: () => void;
  onLockChange: (locked: boolean) => void;
  vastUrl?: string | null;
  waterfallOrder?: AdNetworkId[];
}

export type { AdStatus };

/** In-feed sponsored ad controller supporting VAST video, quartile beacons, skip delays, and fallback cards. */
export function AdController({
  tier,
  onNext,
  onUpgrade,
  onLockChange,
  vastUrl,
  waterfallOrder,
}: AdControllerProps) {
  const [muted, setMuted] = useState(true);
  const videoRef = useRef<HTMLVideoElement>(null);

  const {
    adVideo,
    networkName,
    canSkip,
    timeLeft,
    progress,
    videoError,
    handlePlay,
    handleTimeUpdate,
    handleEnded,
    handleSkip,
    handleClickThrough,
    handleVideoError,
  } = useVastAdSession({
    tier,
    onNext,
    onLockChange,
    vastUrl,
    waterfallOrder,
    videoRef,
  });

  const toggleMute = () => {
    if (videoRef.current) {
      videoRef.current.muted = !videoRef.current.muted;
      setMuted(videoRef.current.muted);
    }
  };

  const hasPlayableVideo = Boolean(adVideo?.videoUrl && !videoError);

  return (
    <div className="relative h-full w-full bg-black flex flex-col justify-between overflow-hidden select-none">
      {/* Background: In-stream video if available, otherwise native dark sponsored card */}
      {hasPlayableVideo ? (
        <div className="absolute inset-0 z-0">
          <video
            ref={videoRef}
            src={adVideo?.videoUrl}
            autoPlay
            playsInline
            muted={muted}
            onPlay={handlePlay}
            onTimeUpdate={handleTimeUpdate}
            onEnded={handleEnded}
            onError={handleVideoError}
            className="h-full w-full object-cover"
          />
        </div>
      ) : (
        <div className="absolute inset-0 bg-gradient-to-b from-[#181818] via-[#121212] to-[#000000]" />
      )}

      <AdTopBanner
        title={adVideo?.title || networkName}
        tier={tier}
        hasVideo={hasPlayableVideo}
        muted={muted}
        onUpgrade={onUpgrade}
        onToggleMute={toggleMute}
      />

      {/* Center: Advertiser message or sponsor card (No lock icon on un-locked cards) */}
      <div className="relative z-10 mx-auto flex max-w-xs flex-col items-center px-4 text-center">
        {!hasPlayableVideo && (
          <>
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-[#181818] ring-1 ring-white/15">
              <span className="text-xs font-bold uppercase tracking-wider text-white/60">Ad</span>
            </div>
            <h2 className="text-lg font-bold text-white">Sponsored Reel</h2>
            <p className="mt-1 text-xs text-white/50 leading-relaxed">
              Experience lightning-fast streaming anywhere with Pulse. Upgrade to Pro for zero ads and full high-definition streaming.
            </p>
          </>
        )}
      </div>

      <AdBottomControls
        clickThroughUrl={adVideo?.clickThroughUrl}
        canSkip={canSkip}
        timeLeft={timeLeft}
        progress={progress}
        onClickThrough={handleClickThrough}
        onSkip={handleSkip}
      />
    </div>
  );
}
