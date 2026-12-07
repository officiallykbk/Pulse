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

/** Wave 5: 2G/3G Photo Carousels ("Swipe Mode") in feed and upload (enabled by default; set VITE_PHOTO_CAROUSELS=false to disable). */
export function isPhotoCarouselsEnabled(): boolean {
  const envVal = import.meta.env.VITE_PHOTO_CAROUSELS;
  return envVal !== 'false' && envVal !== '0';
}
