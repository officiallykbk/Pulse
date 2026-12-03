import { STANDARD_CATEGORIES } from '@/services/adminModeration';
import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { useModalNavigation } from '@/hooks/useModalNavigation';

interface AdminBulkCategoryModalProps {
  selectedCount: number;
  targetCategory: string;
  onTargetCategoryChange: (category: string) => void;
  onCancel: () => void;
  onConfirm: (category: string) => void;
}

/** Modal for assigning a single category to all currently selected videos. */
export function AdminBulkCategoryModal({
  selectedCount,
  targetCategory,
  onTargetCategoryChange,
  onCancel,
  onConfirm,
}: AdminBulkCategoryModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const close = useModalNavigation(true, onCancel, dialogRef);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="assign-category-title" className="w-full max-w-sm rounded-2xl border border-white/10 bg-surface-raised p-5 text-white">
        <h3 id="assign-category-title" className="text-base font-semibold">Assign Category</h3>
        <p className="mt-1 text-xs text-white/60">
          Apply category to {selectedCount} selected videos
        </p>
        <select
          value={targetCategory}
          onChange={(e) => onTargetCategoryChange(e.target.value)}
          className="mt-3 w-full rounded-xl bg-surface-elevated px-3 py-2.5 text-xs font-medium text-white outline-none ring-1 ring-white/10"
        >
          {STANDARD_CATEGORIES.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
        <div className="mt-4 flex justify-end gap-2">
          <button
            onClick={close}
            className="rounded-lg px-3 py-1.5 text-xs text-white/60 hover:text-white"
          >
            Cancel
          </button>
          <button
            onClick={() => onConfirm(targetCategory)}
            className="rounded-lg bg-accent px-4 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover"
          >
            Apply Category
          </button>
        </div>
      </div>
    </div>, document.body
  );
}
