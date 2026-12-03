import { useEffect, type RefObject } from 'react';

/** Blocks all scroll and key input while a mandatory ad lock is active. */
export function useFeedScrollLock(
  scrollRef: RefObject<HTMLElement | null>,
  adLocked: boolean,
) {
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !adLocked) return;

    const preventScroll = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    const preventKeyScroll = (e: KeyboardEvent) => {
      const scrollKeys = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '];
      if (scrollKeys.includes(e.key)) {
        e.preventDefault();
      }
    };

    el.addEventListener('wheel', preventScroll, { passive: false });
    el.addEventListener('touchmove', preventScroll, { passive: false });
    el.addEventListener('keydown', preventKeyScroll, { passive: false });

    return () => {
      el.removeEventListener('wheel', preventScroll);
      el.removeEventListener('touchmove', preventScroll);
      el.removeEventListener('keydown', preventKeyScroll);
    };
  }, [adLocked, scrollRef]);
}
