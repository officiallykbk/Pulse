import { resolveMediaUrl } from '@/lib/mediaUrl';
import type { Video } from '@/types';

/** Returns a downloadable MP4 URL for non-private reels only (never private videos). */
export function getDownloadableMp4Url(video: Video): string | null {
  if (video.visibility === 'private' || video.media_type === 'carousel') return null;
  if (video.share_mp4_url) return resolveMediaUrl(video.share_mp4_url);
  if (video.video_url && !video.video_url.includes('.m3u8')) {
    return resolveMediaUrl(video.video_url);
  }
  return null;
}

/**
 * Shares a non-private reel to WhatsApp:
 * - Uses native Web Share with the watermarked 360p MP4 file when supported.
 * - Falls back to `https://wa.me/?text=...` link share on browsers without file share.
 */
export async function shareToWhatsApp(video: Video, shareUrl: string): Promise<'file' | 'link'> {
  if (video.visibility === 'private') {
    throw new Error('Private videos cannot be shared externally');
  }

  const mp4Url = video.share_mp4_url ? resolveMediaUrl(video.share_mp4_url) : null;
  const shareText = `${video.title} — Watch on Pulse: ${shareUrl}`;

  if (
    mp4Url &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function'
  ) {
    try {
      const response = await fetch(mp4Url);
      if (response.ok) {
        const blob = await response.blob();
        const file = new File([blob], 'pulse-reel.mp4', { type: 'video/mp4' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: video.title,
            text: shareText,
          });
          return 'file';
        }
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        return 'file';
      }
      // Fall through to wa.me link share
    }
  }

  const waUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;
  window.open(waUrl, '_blank', 'noopener,noreferrer');
  return 'link';
}

/** Triggers a direct MP4 download for non-private reels. */
export function saveVideoToDevice(video: Video): boolean {
  const mp4Url = getDownloadableMp4Url(video);
  if (!mp4Url || typeof document === 'undefined') return false;

  const anchor = document.createElement('a');
  anchor.href = mp4Url;
  anchor.download = `${(video.title || 'pulse-reel').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 40)}.mp4`;
  anchor.rel = 'noopener noreferrer';
  anchor.target = '_blank';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  return true;
}
