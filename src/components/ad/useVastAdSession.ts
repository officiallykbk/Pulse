import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { trackFunnelEvent } from '@/lib/funnelTelemetry';
import { loadAppSettings } from '@/lib/settings';
import {
  fetchWaterfallAd,
  safeOpenClickThrough,
  type AdNetworkId,
} from '@/services/adMediation';
import { getSkipDelay } from '@/services/exoclick';
import { fetchVastAd, fireTrackingBeacon, type ParsedVastAd } from '@/services/vast';
import type { UserTier } from '@/types';

export type AdStatus = 'resolving' | 'filled' | 'no-fill' | 'error';

/** Checks if the browser or user has activated Data Saver mode. */
export function isDataSaverActive(): boolean {
  if (typeof navigator !== 'undefined' && (navigator as unknown as { connection?: { saveData?: boolean } }).connection?.saveData) {
    return true;
  }
  try {
    const settings = loadAppSettings();
    return Boolean(settings.dataSaver);
  } catch {
    return false;
  }
}

interface UseVastAdSessionOptions {
  tier: UserTier;
  onNext: () => void;
  onLockChange: (locked: boolean) => void;
  vastUrl?: string | null;
  waterfallOrder?: AdNetworkId[];
  videoRef: RefObject<HTMLVideoElement>;
}

/** Manages VAST waterfall auction, lock countdown, tracking beacons, and click-through CTA. */
export function useVastAdSession({
  tier,
  onNext,
  onLockChange,
  vastUrl,
  waterfallOrder,
  videoRef,
}: UseVastAdSessionOptions) {
  const initialDelay = getSkipDelay(tier);
  const [adStatus, setAdStatus] = useState<AdStatus>('resolving');
  const [canSkip, setCanSkip] = useState(initialDelay <= 0);
  const [timeLeft, setTimeLeft] = useState(initialDelay);
  const [adVideo, setAdVideo] = useState<ParsedVastAd | null>(null);
  const [networkName, setNetworkName] = useState<string>('Pulse Partner');
  const [videoError, setVideoError] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // VAST quartile tracking state
  const quartileFiredRef = useRef({
    start: false,
    firstQuartile: false,
    midpoint: false,
    thirdQuartile: false,
    complete: false,
  });

  // 1. Fetch In-Stream VAST Ad via Mediation Waterfall
  useEffect(() => {
    let cancelled = false;

    async function loadAd() {
      trackFunnelEvent('ad_opportunity', { tier });

      if (isDataSaverActive()) {
        if (!cancelled) {
          setAdStatus('no-fill');
          setCanSkip(true);
          onLockChange(false);
          trackFunnelEvent('ad_no_fill');
        }
        return;
      }

      setAdStatus('resolving');

      try {
        if (vastUrl) {
          const ad = await fetchVastAd(vastUrl);
          if (!cancelled) {
            if (ad?.videoUrl) {
              setAdVideo(ad);
              setNetworkName('Direct Sponsor');
              setAdStatus('filled');
              trackFunnelEvent('ad_filled', { network: 'Direct Sponsor' });
            } else {
              setAdStatus('no-fill');
              setCanSkip(true);
              onLockChange(false);
              trackFunnelEvent('ad_no_fill');
            }
          }
        } else {
          const waterfall = await fetchWaterfallAd(waterfallOrder);
          if (!cancelled) {
            if (waterfall?.ad.videoUrl) {
              setAdVideo(waterfall.ad);
              setNetworkName(waterfall.networkName);
              setAdStatus('filled');
              trackFunnelEvent('ad_filled', { network: waterfall.networkName });
            } else {
              setAdStatus('no-fill');
              setCanSkip(true);
              onLockChange(false);
              trackFunnelEvent('ad_no_fill');
            }
          }
        }
      } catch {
        if (!cancelled) {
          setAdStatus('error');
          setCanSkip(true);
          onLockChange(false);
          trackFunnelEvent('ad_no_fill');
        }
      }
    }

    loadAd();

    return () => {
      cancelled = true;
    };
  }, [vastUrl, waterfallOrder, onLockChange, tier]);

  // 2. Mandatory Lock Countdown for filled video ads
  useEffect(() => {
    if (initialDelay <= 0 || adStatus !== 'filled' || videoError) {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setCanSkip(true);
      onLockChange(false);
      return;
    }

    onLockChange(true);
    setCanSkip(false);
    setTimeLeft(initialDelay);

    timerRef.current = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
          }
          setCanSkip(true);
          onLockChange(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      onLockChange(false);
    };
  }, [initialDelay, adStatus, videoError, onLockChange]);

  // VAST Tracking: Progress Beacons
  const handleTimeUpdate = useCallback(() => {
    const video = videoRef.current;
    if (!video || !adVideo?.trackingUrls || !video.duration) return;

    const percent = (video.currentTime / video.duration) * 100;
    const tracking = adVideo.trackingUrls;

    if (!quartileFiredRef.current.firstQuartile && percent >= 25) {
      quartileFiredRef.current.firstQuartile = true;
      fireTrackingBeacon(tracking.firstQuartile);
    }
    if (!quartileFiredRef.current.midpoint && percent >= 50) {
      quartileFiredRef.current.midpoint = true;
      fireTrackingBeacon(tracking.midpoint);
    }
    if (!quartileFiredRef.current.thirdQuartile && percent >= 75) {
      quartileFiredRef.current.thirdQuartile = true;
      fireTrackingBeacon(tracking.thirdQuartile);
    }
  }, [adVideo, videoRef]);

  // VAST Tracking: Impression & Start
  const handlePlay = useCallback(() => {
    if (!quartileFiredRef.current.start && adVideo?.trackingUrls) {
      quartileFiredRef.current.start = true;
      fireTrackingBeacon(adVideo.trackingUrls.impressions);
      fireTrackingBeacon(adVideo.trackingUrls.start);
    }
  }, [adVideo]);

  // Natural End
  const handleEnded = useCallback(() => {
    if (adVideo?.trackingUrls && !quartileFiredRef.current.complete) {
      quartileFiredRef.current.complete = true;
      fireTrackingBeacon(adVideo.trackingUrls.complete);
    }
    onLockChange(false);
    onNext();
  }, [adVideo, onLockChange, onNext]);

  // User Skip
  const handleSkip = useCallback(() => {
    if (adVideo?.trackingUrls) {
      fireTrackingBeacon(adVideo.trackingUrls.skip);
    }
    onLockChange(false);
    onNext();
  }, [adVideo, onLockChange, onNext]);

  // Click-through
  const handleClickThrough = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      if (adVideo?.trackingUrls) {
        fireTrackingBeacon(adVideo.trackingUrls.clickTracking);
      }
      safeOpenClickThrough(adVideo?.clickThroughUrl);
    },
    [adVideo]
  );

  const handleVideoError = useCallback(() => {
    setVideoError(true);
    setAdStatus('error');
    setCanSkip(true);
    onLockChange(false);
  }, [onLockChange]);

  const progress = initialDelay > 0 ? ((initialDelay - timeLeft) / initialDelay) * 100 : 100;

  return {
    adStatus,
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
  };
}
