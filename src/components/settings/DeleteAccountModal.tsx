import { Shield } from 'lucide-react';
import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { useModalNavigation } from '@/hooks/useModalNavigation';

interface DeleteAccountModalProps {
  open: boolean;
  deleting: boolean;
  deleteError: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Confirmation modal before permanently deleting the user's account and data. */
export function DeleteAccountModal({
  open,
  deleting,
  deleteError,
  onCancel: onDismiss,
  onConfirm,
}: DeleteAccountModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCancel = useModalNavigation(open, onDismiss, dialogRef);
  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm px-4">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="delete-account-title" className="w-full max-w-sm rounded-card bg-surface-raised p-6">
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-error/15">
            <Shield className="h-5 w-5 text-error" />
          </div>
          <h3 id="delete-account-title" className="text-lg font-bold text-white">Delete account?</h3>
        </div>
        <p className="mb-5 text-sm text-white/60">
          This removes your videos, likes, comments and profile activity. This cannot be undone.
        </p>
        {deleteError && (
          <p className="mb-3 rounded-lg bg-error/15 px-3 py-2 text-sm text-error">{deleteError}</p>
        )}
        <div className="flex gap-3">
          <button
            onClick={onCancel}
            className="flex-1 rounded-full border border-white/15 py-3 font-medium text-white/70 transition-colors active:border-white/30"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            disabled={deleting}
            className="flex-1 rounded-full bg-error py-3 font-semibold text-white transition-colors disabled:opacity-50"
          >
            {deleting ? 'Deleting...' : 'Delete'}
          </button>
        </div>
      </div>
    </div>, document.body
  );
}
