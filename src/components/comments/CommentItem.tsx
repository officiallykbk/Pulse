import { memo } from 'react';
import { Flag, Heart, Loader2, MoreHorizontal, Pin, Trash2, VolumeX } from 'lucide-react';
import type { CreatorPreview } from '@/components/CreatorChannelScreen';
import { VerifiedBadge } from '@/components/VerifiedBadge';
import type { CommentWithAuthor } from '@/hooks/useComments';
import { CommentAvatar } from './CommentAvatar';
import { timeAgo } from './commentUtils';

interface CommentItemProps {
  comment: CommentWithAuthor;
  isReply?: boolean;
  isPinned?: boolean;
  isVideoOwner?: boolean;
  currentUserId: string | null;
  repliesByRoot: Map<string, CommentWithAuthor[]>;
  confirmDeleteId: string | null;
  deletingId: string | null;
  actionMenuId: string | null;
  reactionPendingIds: Set<string>;
  onOpenChannel?: (creator: CreatorPreview) => void;
  onHelpful: (comment: CommentWithAuthor) => void;
  onReply: (comment: CommentWithAuthor) => void;
  onTogglePin?: (comment: CommentWithAuthor) => void;
  onToggleActionMenu: (commentId: string) => void;
  onMuteAuthor: (comment: CommentWithAuthor) => void;
  onReport: (comment: CommentWithAuthor) => void;
  onRequestDelete: (commentId: string | null) => void;
  onConfirmDelete: (commentId: string) => void;
}

/** Renders a single comment or reply row along with its action controls and nested replies. */
export const CommentItem = memo(function CommentItem({
  comment,
  isReply = false,
  isPinned = false,
  isVideoOwner = false,
  currentUserId,
  repliesByRoot,
  confirmDeleteId,
  deletingId,
  actionMenuId,
  reactionPendingIds,
  onOpenChannel,
  onHelpful,
  onReply,
  onTogglePin,
  onToggleActionMenu,
  onMuteAuthor,
  onReport,
  onRequestDelete,
  onConfirmDelete,
}: CommentItemProps) {
  const isOwn = currentUserId === comment.user_id;
  const canDelete = isOwn || isVideoOwner;
  const confirmingDelete = confirmDeleteId === comment.id;
  const deleting = deletingId === comment.id;
  const replies = !isReply ? (repliesByRoot.get(comment.id) ?? []) : [];

  const openAuthorChannel = () => {
    onOpenChannel?.({
      id: comment.user_id,
      display_name: comment.author.display_name,
      avatar_url: comment.author.avatar_url,
    });
  };

  return (
    <article
      data-testid={isReply ? `comment-reply-${comment.id}` : `comment-root-${comment.id}`}
      className={`group flex gap-3 ${isReply ? 'pt-2.5' : 'py-4 first:pt-3'}`}
    >
      {onOpenChannel ? (
        <button
          type="button"
          onClick={openAuthorChannel}
          aria-label={`View @${comment.author.display_name}'s channel`}
          className="shrink-0 self-start rounded-full transition-transform active:scale-95"
        >
          <CommentAvatar comment={comment} compact={isReply} />
        </button>
      ) : (
        <CommentAvatar comment={comment} compact={isReply} />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          {onOpenChannel ? (
            <button
              type="button"
              onClick={openAuthorChannel}
              className="inline-flex min-w-0 items-center gap-1 text-left text-sm font-semibold text-white transition-opacity hover:opacity-80"
            >
              <span className="truncate">{comment.author.display_name}</span>
              {comment.author.is_verified && <VerifiedBadge className="h-3.5 w-3.5" />}
            </button>
          ) : (
            <span className="inline-flex min-w-0 items-center gap-1 text-sm font-semibold text-white">
              <span className="truncate">{comment.author.display_name}</span>
              {comment.author.is_verified && <VerifiedBadge className="h-3.5 w-3.5" />}
            </span>
          )}
          {isOwn && (
            <span className="shrink-0 rounded-full bg-accent/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-accent">
              You
            </span>
          )}
          {isPinned && (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-white/10 px-1.5 py-0.5 text-[9px] font-semibold text-white/80">
              <Pin className="h-2.5 w-2.5" />
              Pinned
            </span>
          )}
          <time dateTime={comment.created_at} className="ml-auto shrink-0 text-[11px] text-white/35">
            {timeAgo(comment.created_at)}
          </time>
        </div>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-white/80">
          {comment.text}
        </p>
        {comment.creatorLiked && (
          <div className="mt-1 inline-flex items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-semibold text-accent">
            <Heart className="h-2.5 w-2.5 fill-current" />
            Liked by creator
          </div>
        )}

        <div className="mt-1.5 flex min-h-8 items-center gap-1">
          <button
            type="button"
            onClick={() => onHelpful(comment)}
            disabled={isOwn || reactionPendingIds.has(comment.id)}
            aria-pressed={comment.viewerFoundHelpful}
            aria-label={isOwn ? 'You cannot mark your own comment helpful' : comment.viewerFoundHelpful ? 'Remove helpful reaction' : 'Mark comment helpful'}
            className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold transition disabled:opacity-50 ${comment.viewerFoundHelpful ? 'bg-accent/10 text-accent' : 'text-white/45 hover:bg-white/[0.06] hover:text-white/80'}`}
          >
            <Heart className={`h-3.5 w-3.5 ${comment.viewerFoundHelpful ? 'fill-current' : ''}`} />
            Helpful{comment.helpfulCount > 0 ? ` · ${comment.helpfulCount}` : ''}
          </button>
          <button
            type="button"
            onClick={() => onReply(comment)}
            className="rounded-full px-2.5 py-1 text-xs font-semibold text-white/45 transition hover:bg-white/[0.06] hover:text-white/80"
          >
            Reply
          </button>
          {isVideoOwner && !isReply && onTogglePin && (
            <button
              type="button"
              onClick={() => onTogglePin(comment)}
              className={`flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold transition ${
                isPinned ? 'bg-accent/15 text-accent' : 'text-white/40 hover:bg-white/[0.06] hover:text-white/80'
              }`}
            >
              <Pin className="h-3 w-3" />
              {isPinned ? 'Unpin' : 'Pin'}
            </button>
          )}
          {!isOwn && (
            <div className="relative ml-auto">
              <button
                type="button"
                onClick={() => onToggleActionMenu(comment.id)}
                aria-label="Comment options"
                aria-expanded={actionMenuId === comment.id}
                className="flex h-8 w-8 items-center justify-center rounded-full text-white/35 transition hover:bg-white/[0.06] hover:text-white/80"
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
              {actionMenuId === comment.id && (
                <div className="absolute bottom-full right-0 z-10 mb-1 w-52 overflow-hidden rounded-xl border border-white/10 bg-[#202020] p-1 shadow-xl">
                  <button
                    type="button"
                    onClick={() => onMuteAuthor(comment)}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-xs text-white/75 hover:bg-white/[0.06]"
                  >
                    <VolumeX className="h-3.5 w-3.5" />
                    Hide this person’s comments
                  </button>
                  <div className="my-1 border-t border-white/[0.07]" />
                  <button
                    type="button"
                    onClick={() => onReport(comment)}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-xs text-white/65 hover:bg-white/[0.06]"
                  >
                    <Flag className="h-3.5 w-3.5" />
                    Report comment
                  </button>
                </div>
              )}
            </div>
          )}
          {canDelete && (confirmingDelete ? (
            <div className="flex items-center gap-2 text-[11px]">
              <span className="text-white/40">Remove this?</span>
              <button
                type="button"
                onClick={() => onRequestDelete(null)}
                disabled={deleting}
                className="rounded-full px-2 py-1 font-medium text-white/60 hover:bg-white/10 hover:text-white"
              >
                Keep
              </button>
              <button
                type="button"
                onClick={() => onConfirmDelete(comment.id)}
                disabled={deleting}
                className="flex items-center gap-1 rounded-full bg-error/10 px-2 py-1 font-semibold text-error hover:bg-error/15 disabled:opacity-50"
              >
                {deleting && <Loader2 className="h-3 w-3 animate-spin" />}
                Remove
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onRequestDelete(comment.id)}
              aria-label="Delete comment"
              className="flex h-6 items-center gap-1 rounded-full px-2 text-[10px] text-white/25 transition hover:bg-error/10 hover:text-error"
            >
              <Trash2 className="h-3 w-3" />
              Delete
            </button>
          ))}
        </div>

        {!isReply && replies.length > 0 && (
          <div
            data-testid={`replies-for-${comment.id}`}
            aria-label={`Replies to ${comment.author.display_name}`}
            className="mt-2.5 space-y-2.5 border-l-2 border-white/10 pl-3.5"
          >
            {replies.map((reply) => (
              <CommentItem
                key={reply.id}
                comment={reply}
                isReply
                isVideoOwner={isVideoOwner}
                currentUserId={currentUserId}
                repliesByRoot={repliesByRoot}
                confirmDeleteId={confirmDeleteId}
                deletingId={deletingId}
                actionMenuId={actionMenuId}
                reactionPendingIds={reactionPendingIds}
                onOpenChannel={onOpenChannel}
                onHelpful={onHelpful}
                onReply={onReply}
                onToggleActionMenu={onToggleActionMenu}
                onMuteAuthor={onMuteAuthor}
                onReport={onReport}
                onRequestDelete={onRequestDelete}
                onConfirmDelete={onConfirmDelete}
              />
            ))}
          </div>
        )}
      </div>
    </article>
  );
});
