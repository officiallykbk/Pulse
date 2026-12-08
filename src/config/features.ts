/**
 * Feature flag helpers for staged architecture rollout.
 * Public rollout selectors only — never secrets.
 */
export function isTrustAuthV2Enabled(): boolean {
  const envVal = import.meta.env.VITE_TRUST_AUTH_V2;
  return envVal === 'true' || envVal === '1';
}

/** Wave 3: Scrubbable progress bar & 2x edge press-and-hold (enabled by default; set VITE_PLAYBACK_GESTURES=false to disable). */
export function isPlaybackGesturesEnabled(): boolean {
  const envVal = import.meta.env.VITE_PLAYBACK_GESTURES;
  return envVal !== 'false' && envVal !== '0';
}

/** Wave 3: WhatsApp share & device save for non-private reels (enabled by default; set VITE_WHATSAPP_SHARE=false to disable). */
export function isWhatsAppShareEnabled(): boolean {
  const envVal = import.meta.env.VITE_WHATSAPP_SHARE;
  return envVal !== 'false' && envVal !== '0';
}

/** Wave 5: 2G/3G Photo Carousels ("Swipe Mode") in feed and upload (benched by default; set VITE_PHOTO_CAROUSELS=true to enable). */
export function isPhotoCarouselsEnabled(): boolean {
  const envVal = import.meta.env.VITE_PHOTO_CAROUSELS;
  return envVal === 'true' || envVal === '1';
}

/** Monetization (Tips, Pro Upgrade, Creator Payouts) — benched by default; set VITE_MONETIZATION_ENABLED=true to enable. */
export function isMonetizationEnabled(): boolean {
  const envVal = import.meta.env.VITE_MONETIZATION_ENABLED;
  return envVal === 'true' || envVal === '1';
}

/** Scheduled Publishing (`publish_at` picker) — benched by default; set VITE_SCHEDULED_PUBLISH=true to enable. */
export function isScheduledPublishEnabled(): boolean {
  const envVal = import.meta.env.VITE_SCHEDULED_PUBLISH;
  return envVal === 'true' || envVal === '1';
}

/** Automated Post-Publish Triage button in Admin Console — benched by default; set VITE_AUTO_TRIAGE=true to enable. */
export function isAutoTriageEnabled(): boolean {
  const envVal = import.meta.env.VITE_AUTO_TRIAGE;
  return envVal === 'true' || envVal === '1';
}

/** Verified Creator Badges & admin toggle — benched by default; set VITE_VERIFIED_BADGES=true to enable. */
export function isVerifiedBadgesEnabled(): boolean {
  const envVal = import.meta.env.VITE_VERIFIED_BADGES;
  return envVal === 'true' || envVal === '1';
}
