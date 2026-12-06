import { CheckSquare, Search, Square } from 'lucide-react';
import { STANDARD_CATEGORIES } from '@/services/adminModeration';

export type VideoStatusFilter = 'all' | 'unreviewed' | 'pending_review' | 'published' | 'rejected';

interface AdminVideoFiltersBarProps {
  videoCount: number;
  selectedCount: number;
  loading: boolean;
  searchQuery: string;
  statusFilter: VideoStatusFilter;
  categoryFilter: string;
  onRefresh: () => void;
  onSearchChange: (query: string) => void;
  onStatusChange: (status: VideoStatusFilter) => void;
  onCategoryChange: (category: string) => void;
  onToggleSelectAll: () => void;
  onBulkApprove: () => void;
  onOpenBulkCategory: () => void;
  onBulkDelete: () => void;
}

/** Search, status/category filters, and bulk-action controls for video moderation. */
export function AdminVideoFiltersBar({
  videoCount,
  selectedCount,
  loading,
  searchQuery,
  statusFilter,
  categoryFilter,
  onRefresh,
  onSearchChange,
  onStatusChange,
  onCategoryChange,
  onToggleSelectAll,
  onBulkApprove,
  onOpenBulkCategory,
  onBulkDelete,
}: AdminVideoFiltersBarProps) {
  const allSelected = selectedCount === videoCount && videoCount > 0;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-white/80">
          Content Management & Moderation ({videoCount})
        </h2>
        <button
          onClick={onRefresh}
          disabled={loading}
          className="text-xs text-accent hover:underline disabled:opacity-50"
        >
          Refresh
        </button>
      </div>

      {/* Filters & Search Bar */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-white/40" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search videos by title..."
            className="w-full rounded-xl bg-surface-raised py-2 pl-8 pr-3 text-xs text-white placeholder-white/30 outline-none ring-1 ring-white/10 focus:ring-accent"
          />
        </div>

        <div className="flex items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => onStatusChange(e.target.value as VideoStatusFilter)}
            className="rounded-xl bg-surface-raised px-3 py-2 text-xs font-medium text-white outline-none ring-1 ring-white/10"
          >
            <option value="pending_review">Pending Review</option>
            <option value="unreviewed">Unreviewed Live</option>
            <option value="published">Published</option>
            <option value="rejected">Rejected</option>
            <option value="all">All Statuses</option>
          </select>

          <select
            value={categoryFilter}
            onChange={(e) => onCategoryChange(e.target.value)}
            className="rounded-xl bg-surface-raised px-3 py-2 text-xs font-medium text-white outline-none ring-1 ring-white/10"
          >
            <option value="all">All Categories</option>
            {STANDARD_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Bulk Actions Bar */}
      {videoCount > 0 && (
        <div className="flex items-center justify-between rounded-xl border border-white/5 bg-surface-raised px-3.5 py-2">
          <button
            type="button"
            onClick={onToggleSelectAll}
            className="flex items-center gap-2 text-xs text-white/70 hover:text-white"
          >
            {allSelected ? (
              <CheckSquare className="h-4 w-4 text-accent" />
            ) : (
              <Square className="h-4 w-4 text-white/40" />
            )}
            <span>{selectedCount > 0 ? `${selectedCount} selected` : 'Select All Videos'}</span>
          </button>

          {selectedCount > 0 && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onBulkApprove}
                className="rounded-lg bg-success/20 px-2.5 py-1 text-[11px] font-semibold text-success hover:bg-success/30"
              >
                Approve ({selectedCount})
              </button>
              <button
                type="button"
                onClick={onOpenBulkCategory}
                className="rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white/80 hover:bg-white/20"
              >
                Categorize
              </button>
              <button
                type="button"
                onClick={onBulkDelete}
                className="rounded-lg bg-error/15 px-2.5 py-1 text-[11px] font-semibold text-error hover:bg-error/25"
              >
                Delete ({selectedCount})
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
