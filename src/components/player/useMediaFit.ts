import { useEffect, useState, type RefObject } from 'react';

interface UseMediaFitOptions {
  containerRef: RefObject<HTMLElement | null>;
  videoUrl: string;
}

/** Calculates whether the media should render with 'cover' or 'contain' based on stage and video aspect ratios. */
export function useMediaFit({ containerRef, videoUrl }: UseMediaFitOptions) {
  const [sourceAspect, setSourceAspect] = useState<number | null>(null);
  const [stageAspect, setStageAspect] = useState<number | null>(null);

  useEffect(() => {
    setSourceAspect(null);
  }, [videoUrl]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const measure = () => {
      const rect = container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageAspect(rect.width / rect.height);
      }
    };
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(container);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [containerRef]);

  const mediaFit = sourceAspect !== null && stageAspect !== null && sourceAspect <= 0.8 && stageAspect <= 0.85
    ? 'cover'
    : 'contain';

  return { mediaFit, setSourceAspect };
}
