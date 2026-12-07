import { useState } from 'react';
import {
  CheckCircle,
  CheckSquare,
  Film,
  Layers,
  Loader2,
  Plus,
  Square,
  Tag,
  Trash2,
  XCircle,
} from 'lucide-react';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import {
  REJECTION_REASON_PRESETS,
  STANDARD_CATEGORIES,
  type PendingVideo,
} from '@/services/adminModeration';

interface AdminVideoCardProps {
  video: PendingVideo;
  isSelected: boolean;
  isProcessing: boolean;
  onToggleSelect: (videoId: string) => void;
  onUpdateCategory: (videoId: string, category: string) => void;
  onAddTag: (videoId: string, tag: string) => Promise<boolean>;
  onRemoveTag: (videoId: string, tag: string) => void;
  onApprove: (videoId: string) => void;
  onReject: (videoId: string, reason: string) => Promise<boolean>;
  onDelete: (videoId: string) => void;
}

/** Individual video moderation card with category/tag editing and approval/rejection actions. */
export function AdminVideoCard({
  video,
  isSelected,
  isProcessing,
  onToggleSelect,
  onUpdateCategory,
  onAddTag,
  onRemoveTag,
  onApprove,
  onReject,
  onDelete,
}: AdminVideoCardProps) {
  const [editingTags, setEditingTags] = useState(false);
  const [newTagInput, setNewTagInput] = useState('');
  const [isRejecting, setIsRejecting] = useState(false);
  const [rejectionReason, setRejectionReason] = useState('');

  const handleSubmitTag = async () => {
    const added = await onAddTag(video.id, newTagInput);
    if (added) {
      setNewTagInput('');
    }
  };

  const handleConfirmReject = async () => {
    const rejected = await onReject(video.id, rejectionReason);
    if (rejected) {
      setIsRejecting(false);
      setRejectionReason('');
    }
  };

  const statusBadgeClass =
    video.status === 'published'
      ? 'bg-success/20 text-success'
      : video.status === 'rejected'
      ? 'bg-error/20 text-error'
      : 'bg-warning/20 text-warning';

  const visibilityBadgeClass =
    video.visibility === 'public'
      ? 'bg-accent/20 text-accent'
      : video.visibility === 'age_restricted'
      ? 'bg-warning/20 text-warning'
      : 'bg-white/10 text-white/60';

  return (
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-surface-raised p-4 transition-all">
      <div className="flex items-start gap-3">
        {/* Bulk Selection Checkbox */}
        <button
          type="button"
          onClick={() => onToggleSelect(video.id)}
          className="mt-1 flex-shrink-0 text-white/40 hover:text-white"
          aria-label={isSelected ? 'Deselect video' : 'Select video'}
        >
          {isSelected ? (
            <CheckSquare className="h-4 w-4 text-accent" />
          ) : (
            <Square className="h-4 w-4" />
          )}
        </button>

        <div className="relative h-24 w-16 flex-shrink-0 overflow-hidden rounded-lg bg-black">
          {video.thumbnail_url || video.carousel_images?.[0]?.url ? (
            <img
              src={resolveMediaUrl(video.thumbnail_url || video.carousel_images?.[0]?.url || '')}
              alt={video.title}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-white/20">
              <Film className="h-6 w-6" />
            </div>
          )}
          {video.media_type === 'carousel' ? (
            <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1 text-[9px] font-bold">
              {video.carousel_images?.length ?? 1}p
            </span>
          ) : video.duration_seconds > 0 ? (
            <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1 text-[9px] font-bold">
              {video.duration_seconds}s
            </span>
          ) : null}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h3 className="truncate text-sm font-semibold text-white">{video.title}</h3>
            <div className="flex flex-shrink-0 items-center gap-1.5">
              <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${statusBadgeClass}`}>
                {video.status || 'pending'}
              </span>
              <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${visibilityBadgeClass}`}>
                {video.visibility || 'public'}
              </span>
            </div>
          </div>

          {video.description && (
            <p className="mt-1 line-clamp-2 text-xs text-white/60">{video.description}</p>
          )}

          {/* Category Selector Badge */}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 text-[11px] text-white/50">
              <Layers className="h-3 w-3 text-accent" />
              <span>Category:</span>
              <select
                value={video.category || 'Entertainment'}
                onChange={(e) => onUpdateCategory(video.id, e.target.value)}
                className="rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white/90 outline-none ring-1 ring-white/10 focus:ring-accent"
              >
                {STANDARD_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Inline Tags Editor */}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Tag className="h-3 w-3 text-white/40" />
            {(video.tags || []).map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-white/70"
              >
                #{tag}
                <button
                  type="button"
                  onClick={() => onRemoveTag(video.id, tag)}
                  className="text-white/40 hover:text-white"
                  aria-label={`Remove tag ${tag}`}
                >
                  ×
                </button>
              </span>
            ))}
            {editingTags ? (
              <span className="inline-flex items-center gap-1">
                <input
                  type="text"
                  value={newTagInput}
                  onChange={(e) => setNewTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleSubmitTag();
                    }
                  }}
                  placeholder="tag"
                  className="w-16 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white outline-none ring-1 ring-white/20"
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => void handleSubmitTag()}
                  className="text-[10px] font-semibold text-accent hover:underline"
                >
                  Add
                </button>
                <button
                  type="button"
                  onClick={() => setEditingTags(false)}
                  className="text-[10px] text-white/40 hover:text-white"
                >
                  Cancel
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setEditingTags(true);
                  setNewTagInput('');
                }}
                className="inline-flex items-center gap-0.5 rounded border border-dashed border-white/20 px-1.5 py-0.5 text-[10px] text-white/50 hover:border-accent hover:text-accent"
              >
                <Plus className="h-2.5 w-2.5" />
                Tag
              </button>
            )}
          </div>

          <div className="mt-2 flex items-center gap-2 text-[11px] text-white/40">
            <span>Creator: {video.uploader?.display_name || video.uploader_id?.slice(0, 8) || 'Anonymous'}</span>
            <span>•</span>
            <span>{new Date(video.created_at).toLocaleDateString()}</span>
          </div>
        </div>
      </div>

      {/* Actions rail */}
      <div className="mt-4 flex items-center gap-2 border-t border-white/5 pt-3">
        {video.status === 'pending_review' ? (
          <>
            <button
              onClick={() => onApprove(video.id)}
              disabled={isProcessing}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-success/20 py-2 text-xs font-semibold text-success transition hover:bg-success/30 disabled:opacity-50"
            >
              {isProcessing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle className="h-3.5 w-3.5" />
              )}
              Approve & Publish
            </button>

            <button
              onClick={() => {
                setIsRejecting(true);
                setRejectionReason('');
              }}
              disabled={isProcessing}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-error/15 py-2 text-xs font-semibold text-error transition hover:bg-error/25 disabled:opacity-50"
            >
              <XCircle className="h-3.5 w-3.5" />
              Reject Video
            </button>
          </>
        ) : video.status === 'published' ? (
          <button
            onClick={() => {
              setIsRejecting(true);
              setRejectionReason('Unpublished by moderator');
            }}
            disabled={isProcessing}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-warning/15 py-2 text-xs font-semibold text-warning transition hover:bg-warning/25 disabled:opacity-50"
          >
            <XCircle className="h-3.5 w-3.5" />
            Unpublish Video
          </button>
        ) : (
          <button
            onClick={() => onApprove(video.id)}
            disabled={isProcessing}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-success/20 py-2 text-xs font-semibold text-success transition hover:bg-success/30 disabled:opacity-50"
          >
            <CheckCircle className="h-3.5 w-3.5" />
            Restore to Feed
          </button>
        )}

        <button
          onClick={() => onDelete(video.id)}
          disabled={isProcessing}
          title="Delete Video"
          aria-label="Delete video"
          className="flex h-9 w-9 items-center justify-center rounded-xl bg-error/10 text-error/80 hover:bg-error/20 hover:text-error disabled:opacity-40"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>

      {/* Rejection reason inline prompt with Preset shortcuts */}
      {isRejecting && (
        <div className="mt-3 rounded-xl border border-error/20 bg-black/40 p-3">
          <label className="block text-xs font-semibold text-error">Rejection Reason</label>
          <input
            type="text"
            value={rejectionReason}
            onChange={(e) => setRejectionReason(e.target.value)}
            placeholder="e.g. Inappropriate content, poor audio quality"
            className="mt-1 w-full rounded-lg bg-surface-raised px-3 py-2 text-xs text-white placeholder-white/30 outline-none ring-1 ring-white/10 focus:ring-error"
          />

          {/* Standard Presets */}
          <div className="mt-2 flex flex-wrap gap-1">
            {REJECTION_REASON_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setRejectionReason(preset)}
                className="rounded bg-white/5 px-2 py-0.5 text-[10px] text-white/70 hover:bg-white/10"
              >
                {preset}
              </button>
            ))}
          </div>

          <div className="mt-3 flex justify-end gap-2">
            <button
              onClick={() => setIsRejecting(false)}
              className="rounded-lg px-3 py-1.5 text-xs text-white/50 hover:text-white"
            >
              Cancel
            </button>
            <button
              onClick={() => void handleConfirmReject()}
              className="rounded-lg bg-error px-3 py-1.5 text-xs font-semibold text-white hover:bg-error/90"
            >
              Confirm Rejection
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
