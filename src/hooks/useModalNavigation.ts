import { useCallback, useEffect, useRef, useSyncExternalStore, type RefObject } from 'react';
import { modalNavigation } from '@/lib/modalNavigation';

export function useModalNavigation(open: boolean, onDismiss: () => void, element: RefObject<HTMLElement | null>) {
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  const mounted = useRef(false);
  const handle = useRef<ReturnType<typeof modalNavigation.register> | null>(null);

  useEffect(() => {
    mounted.current = true;
    if (open && !handle.current) handle.current = modalNavigation.register(() => dismissRef.current(), () => element.current);
    if (!open && handle.current) {
      handle.current.dispose();
      handle.current = null;
    }
    return () => {
      mounted.current = false;
      // React StrictMode replays effects; retain the same visit during that replay.
      queueMicrotask(() => {
        if (!mounted.current) {
          handle.current?.dispose();
          handle.current = null;
        }
      });
    };
  }, [open, element]);

  return useCallback(() => handle.current?.close() ?? Promise.resolve(), []);
}

export function useModalOpen() {
  return useSyncExternalStore(modalNavigation.subscribe, modalNavigation.isOpen, () => false);
}
