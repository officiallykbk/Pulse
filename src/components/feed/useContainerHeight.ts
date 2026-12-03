import { useEffect, useRef, useState, type RefObject } from 'react';

/** Tracks the exact clientHeight of the feed container with ResizeObserver and window events. */
export function useContainerHeight(containerRef: RefObject<HTMLElement | null>) {
  const [containerHeight, setContainerHeight] = useState<number>(() => {
    if (typeof window !== 'undefined' && window.innerHeight > 0) {
      return window.innerHeight;
    }
    return 800;
  });

  const heightRef = useRef(containerHeight);
  heightRef.current = containerHeight;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const measureHeight = () => {
      const h = el.clientHeight;
      if (h > 0 && Math.abs(h - heightRef.current) > 2) {
        heightRef.current = h;
        setContainerHeight(h);
      }
    };

    measureHeight();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const h = Math.round(entry.contentRect.height);
          if (h > 0 && Math.abs(h - heightRef.current) > 2) {
            heightRef.current = h;
            setContainerHeight(h);
          }
        }
      });
      ro.observe(el);
    }

    window.addEventListener('resize', measureHeight);
    window.addEventListener('orientationchange', measureHeight);

    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', measureHeight);
      window.removeEventListener('orientationchange', measureHeight);
    };
  }, [containerRef]);

  return containerHeight;
}
