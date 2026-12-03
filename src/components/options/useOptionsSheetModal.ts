import { useEffect, useRef } from 'react';
import { useModalNavigation } from '@/hooks/useModalNavigation';

interface UseOptionsSheetModalOptions {
  open: boolean;
  onClose: () => void;
}

export function useOptionsSheetModal({ open, onClose }: UseOptionsSheetModalOptions) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const close = useModalNavigation(open, onClose, dialogRef);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  return {
    dialogRef,
    closeButtonRef,
    close,
  };
}
