import { Loader2, Trash2 } from 'lucide-react';
import type { ModerationComment } from '@/services/adminModeration';

interface AdminCommentsTabProps {
  comments: ModerationComment[];
  loading: boolean;
  deletingCommentId: string | null;
  onRefresh: () => void;
  onDeleteComment: (commentId: string) => void;
}

/** Moderation tab listing recent comments with admin deletion controls. */
export function AdminCommentsTab({
  comments,
  loading,
  deletingCommentId,
  onRefresh,
  onDeleteComment,
}: AdminCommentsTabProps) {
  return (
    <div className="mt-6 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-white/80">
          Recent Comments Moderation
        </h2>
        <button
          onClick={onRefresh}
          disabled={loading}
          className="text-xs text-accent hover:underline disabled:opacity-50"
        >
          Refresh
        </button>
      </div>

      {loading ? (
        <div className="flex h-32 items-center justify-center rounded-2xl bg-surface-raised">
          <Loader2 className="h-5 w-5 animate-spin text-white/40" />
        </div>
      ) : comments.length === 0 ? (
        <div className="rounded-2xl border border-white/5 bg-surface-raised p-8 text-center text-white/40">
          No recent comments found.
        </div>
      ) : (
        comments.map((comment) => (
          <div
            key={comment.id}
            className="flex items-start justify-between gap-3 rounded-xl border border-white/5 bg-surface-raised p-3.5"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-white">
                  {comment.author?.display_name || 'Pulse user'}
                </span>
                <span className="text-[10px] text-white/40">
                  on "{comment.video_title}"
                </span>
              </div>
              <p className="mt-1 text-xs text-white/80">{comment.text}</p>
              <span className="mt-1 block text-[10px] text-white/30">
                {new Date(comment.created_at).toLocaleString()}
              </span>
            </div>

            <button
              onClick={() => onDeleteComment(comment.id)}
              disabled={deletingCommentId === comment.id}
              title="Delete Comment"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-white/40 hover:bg-error/15 hover:text-error disabled:opacity-40"
            >
              {deletingCommentId === comment.id ? (
                <Loader2 className="h-4 w-4 animate-spin text-error" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
            </button>
          </div>
        ))
      )}
    </div>
  );
}
