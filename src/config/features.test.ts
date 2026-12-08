import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  isAutoTriageEnabled,
  isMonetizationEnabled,
  isPhotoCarouselsEnabled,
  isPlaybackGesturesEnabled,
  isScheduledPublishEnabled,
  isTrustAuthV2Enabled,
  isVerifiedBadgesEnabled,
  isWhatsAppShareEnabled,
} from './features';

describe('client feature flags', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns false when VITE_TRUST_AUTH_V2 is unset', () => {
    vi.stubEnv('VITE_TRUST_AUTH_V2', '');
    expect(isTrustAuthV2Enabled()).toBe(false);
  });

  it('returns true when VITE_TRUST_AUTH_V2 is "true" or "1"', () => {
    vi.stubEnv('VITE_TRUST_AUTH_V2', 'true');
    expect(isTrustAuthV2Enabled()).toBe(true);

    vi.stubEnv('VITE_TRUST_AUTH_V2', '1');
    expect(isTrustAuthV2Enabled()).toBe(true);
  });

  it('returns false for other values', () => {
    vi.stubEnv('VITE_TRUST_AUTH_V2', 'false');
    expect(isTrustAuthV2Enabled()).toBe(false);

    vi.stubEnv('VITE_TRUST_AUTH_V2', '0');
    expect(isTrustAuthV2Enabled()).toBe(false);
  });

  it('keeps core playback gestures & WhatsApp share ON by default while benching early features OFF', () => {
    expect(isPlaybackGesturesEnabled()).toBe(true);
    expect(isWhatsAppShareEnabled()).toBe(true);
    expect(isPhotoCarouselsEnabled()).toBe(false);
    expect(isMonetizationEnabled()).toBe(false);
    expect(isScheduledPublishEnabled()).toBe(false);
    expect(isAutoTriageEnabled()).toBe(false);
    expect(isVerifiedBadgesEnabled()).toBe(false);
  });

  it('allows opting into benched features via env flags', () => {
    vi.stubEnv('VITE_PHOTO_CAROUSELS', 'true');
    vi.stubEnv('VITE_MONETIZATION_ENABLED', 'true');
    vi.stubEnv('VITE_SCHEDULED_PUBLISH', 'true');
    vi.stubEnv('VITE_AUTO_TRIAGE', 'true');
    vi.stubEnv('VITE_VERIFIED_BADGES', 'true');

    expect(isPhotoCarouselsEnabled()).toBe(true);
    expect(isMonetizationEnabled()).toBe(true);
    expect(isScheduledPublishEnabled()).toBe(true);
    expect(isAutoTriageEnabled()).toBe(true);
    expect(isVerifiedBadgesEnabled()).toBe(true);
  });
});
