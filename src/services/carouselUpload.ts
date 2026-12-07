import { sessionService } from '@/services/session';
import { supabase } from '@/services/supabase';
import { validateImageFile } from '@/services/videoUpload';
import type { CarouselSlide } from '@/types';

export const MAX_CAROUSEL_SLIDES = 10;
export const MAX_CAPTIONS_BYTES = 256 * 1024; // 256KB

/**
 * Resizes and compresses a client image file into a compact WebP (target <=300KB)
 * using an off-screen HTML5 canvas for fast 2G/3G loading.
 * Gracefully returns the original file in headless/jsdom environments.
 */
export async function compressImageToWebp(
  file: File,
  maxDimension = 1080,
  quality = 0.82
): Promise<{ blob: Blob; width: number; height: number }> {
  const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
  if (isJsdom || typeof document === 'undefined' || typeof Image === 'undefined' || !window.URL?.createObjectURL) {
    return { blob: file, width: 1080, height: 1350 };
  }

  return new Promise((resolve) => {
    let objectUrl = '';
    try {
      objectUrl = URL.createObjectURL(file);
    } catch {
      resolve({ blob: file, width: 1080, height: 1350 });
      return;
    }

    const img = new Image();
    const timer = window.setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
      resolve({ blob: file, width: 1080, height: 1350 });
    }, 3000);

    img.onload = () => {
      window.clearTimeout(timer);
      URL.revokeObjectURL(objectUrl);
      const srcW = img.naturalWidth || 1080;
      const srcH = img.naturalHeight || 1350;
      const scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
      const targetW = Math.max(1, Math.round(srcW * scale));
      const targetH = Math.max(1, Math.round(srcH * scale));

      try {
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ blob: file, width: targetW, height: targetH });
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        canvas.toBlob(
          (webpBlob) => {
            resolve({
              blob: webpBlob && webpBlob.size > 0 ? webpBlob : file,
              width: targetW,
              height: targetH,
            });
          },
          'image/webp',
          quality
        );
      } catch {
        resolve({ blob: file, width: targetW, height: targetH });
      }
    };

    img.onerror = () => {
      window.clearTimeout(timer);
      URL.revokeObjectURL(objectUrl);
      resolve({ blob: file, width: 1080, height: 1350 });
    };

    img.src = objectUrl;
  });
}

/**
 * Compresses and uploads a single carousel slide via `/api/uploads/sign` (`prefix: 'carousel'`).
 */
export async function uploadCarouselSlide(
  file: File,
  index: number,
  signal?: AbortSignal
): Promise<CarouselSlide> {
  const check = validateImageFile(file);
  if (!check.valid) {
    throw new Error(check.error || 'Invalid image file');
  }

  const { blob, width, height } = await compressImageToWebp(file);
  const mimeType = blob.type || 'image/webp';
  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/jpeg' ? 'jpg' : 'webp';

  if (signal?.aborted) {
    throw new DOMException('Upload aborted by user', 'AbortError');
  }

  try {
    const csrf = sessionService.getCsrfToken();
    const signRes = await fetch('/api/uploads/sign', {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        ...(csrf ? { 'x-csrf-token': csrf } : {}),
      },
      body: JSON.stringify({
        fileName: `slide_${index + 1}.${ext}`,
        fileSize: Math.max(1, blob.size),
        mimeType,
        prefix: 'carousel',
      }),
    });

    if (signRes.ok) {
      const data = (await signRes.json()) as { uploadUrl?: string; publicUrl?: string };
      if (data.uploadUrl && data.publicUrl) {
        const putRes = await fetch(data.uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': mimeType },
          body: blob,
          signal,
        });
        if (putRes.ok) {
          return { url: data.publicUrl, width, height };
        }
      }
    }
  } catch (err) {
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw err;
    }
    // Fall back to direct storage upload in test environments
  }

  const filePath = `carousel/slide_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 7)}.${ext}`;
  const { error } = await supabase.storage.from('videos').upload(filePath, blob, {
    contentType: mimeType,
    cacheControl: '31536000',
    upsert: false,
  });
  if (error) {
    throw new Error(`Slide upload failed: ${error.message}`);
  }
  const { data: urlData } = supabase.storage.from('videos').getPublicUrl(filePath);
  return { url: urlData.publicUrl, width, height };
}

/**
 * Validates and uploads a WebVTT (.vtt) captions file via `/api/uploads/sign` (`prefix: 'captions'`).
 */
export async function validateAndUploadCaptionsFile(
  file: File,
  signal?: AbortSignal
): Promise<string> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (ext !== 'vtt' && file.type !== 'text/vtt') {
    throw new Error('Only WebVTT (.vtt) subtitle files are supported.');
  }
  if (file.size <= 0 || file.size > MAX_CAPTIONS_BYTES) {
    throw new Error('Captions file must be under 256KB.');
  }

  try {
    const csrf = sessionService.getCsrfToken();
    const signRes = await fetch('/api/uploads/sign', {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        ...(csrf ? { 'x-csrf-token': csrf } : {}),
      },
      body: JSON.stringify({
        fileName: file.name.endsWith('.vtt') ? file.name : `${file.name}.vtt`,
        fileSize: file.size,
        mimeType: 'text/vtt',
        prefix: 'captions',
      }),
    });

    if (signRes.ok) {
      const data = (await signRes.json()) as { uploadUrl?: string; publicUrl?: string };
      if (data.uploadUrl && data.publicUrl) {
        const putRes = await fetch(data.uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': 'text/vtt' },
          body: file,
          signal,
        });
        if (putRes.ok) {
          return data.publicUrl;
        }
      }
    }
  } catch (err) {
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw err;
    }
  }

  const filePath = `captions/cap_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.vtt`;
  const { error } = await supabase.storage.from('videos').upload(filePath, file, {
    contentType: 'text/vtt',
    cacheControl: '86400',
    upsert: false,
  });
  if (error) {
    throw new Error(`Captions upload failed: ${error.message}`);
  }
  const { data: urlData } = supabase.storage.from('videos').getPublicUrl(filePath);
  return urlData.publicUrl;
}
