import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useSoundState } from '@/hooks/useSoundState';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import type { CarouselSlide } from '@/types';
import type { PlayerSlotState } from './useHlsSlotPlayer';

interface CarouselPlayerProps {
  slides: CarouselSlide[];
  audioUrl?: string | null;
  isActive?: boolean;
  slotState?: PlayerSlotState;
  onTap?: () => void;
}

function isPlayableAudioUrl(url?: string | null): boolean {
  if (!url) return false;
  return /\.(mp3|m4a|aac|ogg|wav|webm|mp4)(\?|$)/i.test(url);
}

/**
 * Lightweight 3-slot-compatible horizontal photo carousel ("Swipe Mode") with optional audio.
 * Releases off-slot slide decodes on `idle` to preserve 1–2 GB RAM Android Go budget.
 */
export const CarouselPlayer = memo(function CarouselPlayer({
  slides,
  audioUrl,
  isActive = false,
  slotState: explicitSlotState,
  onTap,
}: CarouselPlayerProps) {
  const slotState: PlayerSlotState = explicitSlotState ?? (isActive ? 'active' : 'idle');
  const trackRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [slideIndex, setSlideIndex] = useState(0);
  const { isMuted } = useSoundState();

  const resolvedAudioUrl = isPlayableAudioUrl(audioUrl) ? resolveMediaUrl(audioUrl) : null;

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.muted = isMuted;
  }, [isMuted]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !resolvedAudioUrl) return;

    if (slotState === 'idle') {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      return;
    }

    if (slotState === 'paused' || slotState === 'prefetch') {
      audio.pause();
      return;
    }

    if (slotState === 'active') {
      if (audio.src !== resolvedAudioUrl) {
        audio.src = resolvedAudioUrl;
      }
      audio.muted = isMuted;
      audio.play().catch(() => {});
    }
  }, [slotState, resolvedAudioUrl, isMuted]);

  const handleScroll = useCallback(() => {
    const el = trackRef.current;
    if (!el || el.clientWidth <= 0) return;
    const idx = Math.min(slides.length - 1, Math.max(0, Math.round(el.scrollLeft / el.clientWidth)));
    setSlideIndex(idx);
  }, [slides.length]);

  const scrollToSlide = (targetIdx: number) => {
    const el = trackRef.current;
    if (!el) return;
    const clamped = Math.min(slides.length - 1, Math.max(0, targetIdx));
    el.scrollTo({ left: clamped * el.clientWidth, behavior: 'smooth' });
    setSlideIndex(clamped);
  };

  // On idle slots, keep only the first cover slide mounted to cap decoded bitmap memory
  const renderedSlides = slotState === 'idle' ? slides.slice(0, 1) : slides;

  return (
    <div className="group absolute inset-0 overflow-hidden bg-black" data-testid="carousel-player">
      <div
        ref={trackRef}
        onScroll={handleScroll}
        onClick={onTap}
        className="flex h-full w-full snap-x snap-mandatory overflow-x-auto overscroll-x-contain"
        style={{
          scrollbarWidth: 'none',
          touchAction: 'pan-x pan-y',
        }}
      >
        {renderedSlides.map((slide, idx) => {
          const src = resolveMediaUrl(slide.url);
          return (
            <div
              key={`${slide.url}-${idx}`}
              className="flex h-full w-full shrink-0 snap-center items-center justify-center bg-black"
            >
              {src && (
                <img
                  src={src}
                  alt={slide.alt || `Slide ${idx + 1}`}
                  loading={idx === 0 ? 'eager' : 'lazy'}
                  decoding="async"
                  className="max-h-full w-full object-contain select-none"
                  draggable={false}
                />
              )}
            </div>
          );
        })}
      </div>

      {resolvedAudioUrl && <audio ref={audioRef} loop preload={slotState === 'idle' ? 'none' : 'auto'} />}

      {slides.length > 1 && slotState !== 'idle' && (
        <>
          <div
            data-testid="carousel-counter"
            className="pointer-events-none absolute right-3.5 top-16 z-20 rounded-full bg-black/55 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-white backdrop-blur-sm"
          >
            {slideIndex + 1} / {slides.length}
          </div>

          <div className="pointer-events-none absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5">
            {slides.map((s, idx) => (
              <span
                key={`${s.url}-dot-${idx}`}
                className={`h-1.5 rounded-full transition-all ${
                  idx === slideIndex ? 'w-4 bg-white' : 'w-1.5 bg-white/40'
                }`}
              />
            ))}
          </div>

          {slideIndex > 0 && (
            <button
              type="button"
              aria-label="Previous photo"
              onClick={(e) => {
                e.stopPropagation();
                scrollToSlide(slideIndex - 1);
              }}
              className="absolute left-3 top-1/2 z-20 hidden h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white/85 opacity-0 backdrop-blur-sm transition group-hover:opacity-100 hover:bg-black/75 sm:flex"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}

          {slideIndex < slides.length - 1 && (
            <button
              type="button"
              aria-label="Next photo"
              onClick={(e) => {
                e.stopPropagation();
                scrollToSlide(slideIndex + 1);
              }}
              className="absolute right-14 top-1/2 z-20 hidden h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white/85 opacity-0 backdrop-blur-sm transition group-hover:opacity-100 hover:bg-black/75 sm:flex"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          )}
        </>
      )}
    </div>
  );
});
