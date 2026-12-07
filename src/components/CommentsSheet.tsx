import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, MessageCircle, MessageCircleOff, RefreshCw, VolumeX, X } from 'lucide-react';
import { toast } from 'sonner';
import { useComments, type CommentWithAuthor } from '@/hooks/useComments';
import type { CreatorPreview } from '@/components/CreatorChannelScreen';
import { setPinnedComment } from '@/services/creatorVideoService';
import { blockUser } from '@/services/userBlocksService';
import { CommentSkeleton } from './comments/CommentAvatar';
import { CommentComposer } from './comments/CommentComposer';
import { CommentItem } from './comments/CommentItem';
import { buildCommentThreads } from './comments/commentUtils';
import { useCommentSheetEffects } from './comments/useCommentSheetEffects';
import { useModalNavigation } from '@/hooks/useModalNavigation';
import type { RequireAuth } from '@/lib/authIntent';
import { SafetyReportDialog } from './safety/SafetyReportDialog';

interface CommentsSheetProps {
  videoId: string;
  videoOwnerId?: string | null;
  commentsEnabled?: boolean;
  pinnedCommentId?: string | null;
  onPinnedCommentChange?: (commentId: string | null) => void;
  open: boolean;
  onClose: () => void;
  onCommentCountChange?: (delta: number) => void;
  onOpenChannel?: (creator: CreatorPreview) => void;
  onRequireAuth?: RequireAuth;
}

/** Accessible modal bottom-sheet / dialog for viewing, posting, and moderating video comments. */
export function CommentsSheet({
  videoId,
  videoOwnerId,
  commentsEnabled = true,
  pinnedCommentId: initialPinnedCommentId = null,
  onPinnedCommentChange,
  open,
  onClose: onDismiss,
  onCommentCountChange,
  onOpenChannel,
  onRequireAuth,
}: CommentsSheetProps) {
  const {
    comments,
    loading,
    posting,
    error: loadError,
    postComment,
    deleteComment,
    toggleHelpful,
    refetch,
  } = useComments(videoId, open, videoOwnerId);
  const [pinnedCommentId, setPinnedCommentId] = useState<string | null>(initialPinnedCommentId);
  useEffect(() => {
    setPinnedCommentId(initialPinnedCommentId);
  }, [initialPinnedCommentId, videoId]);
  const [text, setText] = useState('');
  const [composerError, setComposerError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<CommentWithAuthor | null>(null);
  const [actionMenuId, setActionMenuId] = useState<string | null>(null);
  const [mutedAuthorIds, setMutedAuthorIds] = useState<Set<string>>(() => new Set());
  const [reportComment, setReportComment] = useState<CommentWithAuthor | null>(null);
  const [reactionPendingIds, setReactionPendingIds] = useState<Set<string>>(() => new Set());

  const postingRef = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const onClose = useModalNavigation(open, onDismiss, dialogRef);
  const [authRevision, setAuthRevision] = useState(0);
  const continueComment = () => {
    setAuthRevision((revision) => revision + 1);
    inputRef.current?.focus();
  };

  const { currentUserId, isBanned, banReason } = useCommentSheetEffects({
    open,
    authRevision,
  });

  useEffect(() => {
    if (!open) {
      setText('');
      setComposerError(null);
      setConfirmDeleteId(null);
      setDeletingId(null);
      setReplyTo(null);
      setActionMenuId(null);
      setReportComment(null);
      setMutedAuthorIds(new Set());
      setReactionPendingIds(new Set());
    }
  }, [open]);

  useEffect(() => {
    if (!inputRef.current) return;
    inputRef.current.style.height = 'auto';
    inputRef.current.style.height = `${Math.min(inputRef.current.scrollHeight, 112)}px`;
  }, [text]);

  if (!open || typeof document === 'undefined') return null;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!text.trim() || postingRef.current) return;
    if (!currentUserId && onRequireAuth) {
      onRequireAuth({ reason: 'comment', resume: continueComment });
      return;
    }

    postingRef.current = true;
    setComposerError(null);
    const commentText = text.trim();
    const parentCommentId = replyTo?.id ?? null;
    let error: string | null;
    try {
      ({ error } = parentCommentId
        ? await postComment(commentText, parentCommentId)
        : await postComment(commentText));
    } catch {
      error = 'Could not post your comment. Check your connection and try again.';
    } finally {
      postingRef.current = false;
    }
    if (error) {
      setComposerError(error);
      return;
    }

    setText('');
    setReplyTo(null);
    if (inputRef.current) inputRef.current.style.height = 'auto';
    onCommentCountChange?.(1);
    if (!parentCommentId && typeof listRef.current?.scrollTo === 'function') {
      listRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
    toast.success('Your comment is live.');
  };

  const handleReply = (comment: CommentWithAuthor) => {
    if (!currentUserId) {
      if (onRequireAuth) onRequireAuth({ reason: 'comment', resume: () => {
        setReplyTo(comment);
        setText((current) => `@${comment.author.display_name} ${current}`);
        continueComment();
      } });
      else toast('Sign in to reply to comments.');
      return;
    }
    setReplyTo(comment);
    setText((current) => current.startsWith(`@${comment.author.display_name} `)
      ? current
      : `@${comment.author.display_name} ${current}`);
    inputRef.current?.focus();
  };

  const handleDelete = async (commentId: string) => {
    if (deletingId) return;

    setDeletingId(commentId);
    setComposerError(null);
    const { error, removedCount } = await deleteComment(commentId);
    setDeletingId(null);
    setConfirmDeleteId(null);

    if (error) {
      setComposerError(error);
      return;
    }

    if (pinnedCommentId === commentId) {
      setPinnedCommentId(null);
      onPinnedCommentChange?.(null);
    }
    onCommentCountChange?.(-(removedCount ?? 1));
    toast('Comment removed');
  };

  const handleHelpful = async (comment: CommentWithAuthor) => {
    if (!currentUserId) {
      toast('Sign in to mark comments helpful.');
      return;
    }
    setReactionPendingIds((current) => new Set(current).add(comment.id));
    const { error } = await toggleHelpful(comment.id);
    setReactionPendingIds((current) => {
      const next = new Set(current);
      next.delete(comment.id);
      return next;
    });
    if (error) toast.error(error);
  };

  const handleMuteAuthor = (comment: CommentWithAuthor) => {
    setMutedAuthorIds((current) => new Set(current).add(comment.user_id));
    setActionMenuId(null);
    if (currentUserId && comment.user_id !== currentUserId) {
      void blockUser(comment.user_id).catch(() => {});
    }
    toast(`Comments from ${comment.author.display_name} hidden.`);
  };

  const isVideoOwner = Boolean(currentUserId && videoOwnerId && currentUserId === videoOwnerId);

  const handleTogglePin = async (comment: CommentWithAuthor) => {
    const prevPinned = pinnedCommentId;
    const nextPinned = prevPinned === comment.id ? null : comment.id;
    setPinnedCommentId(nextPinned);
    try {
      await setPinnedComment(videoId, nextPinned);
      onPinnedCommentChange?.(nextPinned);
      toast.success(nextPinned ? 'Comment pinned to top' : 'Comment unpinned');
    } catch {
      setPinnedCommentId(prevPinned);
      toast.error('Could not update pinned comment');
    }
  };

  const visibleComments = comments.filter((comment) => !mutedAuthorIds.has(comment.user_id));
  const { topLevel: rawTopLevel, repliesByRoot } = buildCommentThreads(visibleComments);
  const topLevelComments = pinnedCommentId
    ? [...rawTopLevel].sort((a, b) => (a.id === pinnedCommentId ? -1 : b.id === pinnedCommentId ? 1 : 0))
    : rawTopLevel;

  return createPortal(
    <div
      className="comments-overlay fixed left-0 z-[110] flex w-full items-end justify-center md:items-center md:px-6 md:py-8"
      style={{
        top: 'var(--pulse-visual-viewport-top, 0px)',
        height: 'var(--pulse-visual-viewport-height, 100dvh)',
      }}
      role="presentation"
    >
      <button
        type="button"
        aria-label="Close comments"
        className="absolute inset-0 cursor-default bg-black/70 backdrop-blur-sm"
        onClick={onClose}
      />

      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="comments-title"
        className="comments-dialog relative flex h-[min(88dvh,760px)] w-full max-w-xl flex-col overflow-hidden rounded-t-[24px] border-t border-white/10 bg-[#101010] shadow-2xl md:h-[min(82vh,760px)] md:rounded-2xl md:border md:border-white/10"
        style={{ animation: 'slideUp 0.25s ease-out' }}
      >
        <div className="mx-auto mb-2 mt-3 h-1 w-10 rounded-full bg-white/20 md:hidden" />

        <header className="flex items-center justify-between border-b border-white/[0.07] px-5 pb-4 pt-1 md:px-6 md:pt-5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent/10 ring-1 ring-accent/20">
              <MessageCircle className="h-[19px] w-[19px] text-accent" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 id="comments-title" className="truncate text-base font-bold text-white">
                  Comments
                </h2>
                {!loading && comments.length > 0 && (
                  <span aria-label={`${comments.length} comments loaded`} className="rounded-full bg-white/[0.07] px-2 py-0.5 text-[10px] font-semibold tabular-nums text-white/60">
                    {comments.length}
                  </span>
                )}
              </div>
              <p className="text-xs text-white/45">Join the conversation and share your take.</p>
            </div>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close comments"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-white/60 transition hover:bg-white/10 hover:text-white active:scale-95"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div
          ref={listRef}
          className="flex-1 overflow-y-auto overscroll-contain px-5 py-2 md:px-6 md:py-3"
          style={{ scrollbarWidth: 'none' }}
          aria-busy={loading}
          aria-live="polite"
        >
          {loading && (
            <div className="divide-y divide-white/[0.06]" aria-label="Loading comments">
              <CommentSkeleton />
              <CommentSkeleton />
              <CommentSkeleton />
            </div>
          )}

          {!loading && loadError && (
            <div className="flex min-h-52 flex-col items-center justify-center px-6 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-error/10">
                <AlertCircle className="h-6 w-6 text-error" />
              </div>
              <p className="text-base font-semibold text-white">Comments couldn’t load</p>
              <p className="mt-1 max-w-64 text-xs leading-5 text-white/45">{loadError}</p>
              <button
                type="button"
                onClick={() => void refetch()}
                className="mt-4 flex items-center gap-2 rounded-full bg-white/10 px-4 py-2 text-xs font-semibold text-white transition hover:bg-white/15 active:scale-95"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Try again
              </button>
            </div>
          )}

          {!loading && !loadError && comments.length === 0 && (
            <div className="flex min-h-52 flex-col items-center justify-center px-6 text-center">
              <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-accent/10 ring-1 ring-accent/20">
                <MessageCircle className="h-7 w-7 text-accent" />
              </div>
              <p className="text-lg font-bold tracking-tight text-white">Your take belongs here.</p>
              <p className="mt-2 max-w-72 text-sm leading-6 text-white/45">
                Start the conversation. What stood out to you?
              </p>
            </div>
          )}

          {!loading && !loadError && comments.length > 0 && visibleComments.length === 0 && (
            <div className="flex min-h-52 flex-col items-center justify-center px-6 text-center">
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-white/[0.06]">
                <VolumeX className="h-6 w-6 text-white/55" />
              </div>
              <p className="text-base font-semibold text-white">You’ve hidden these comments</p>
              <p className="mt-1 max-w-64 text-sm leading-6 text-white/45">
                Hidden authors stay hidden for this session.
              </p>
              <button
                type="button"
                onClick={() => setMutedAuthorIds(new Set())}
                className="mt-4 rounded-full bg-white/[0.08] px-4 py-2 text-xs font-semibold text-white/80 hover:bg-white/[0.12]"
              >
                Show comments again
              </button>
            </div>
          )}

          {!loading && !loadError && visibleComments.length > 0 && (
            <div className="divide-y divide-white/[0.07]">
              {topLevelComments.map((comment) => (
                <CommentItem
                  key={comment.id}
                  comment={comment}
                  isPinned={comment.id === pinnedCommentId}
                  isVideoOwner={isVideoOwner}
                  currentUserId={currentUserId}
                  repliesByRoot={repliesByRoot}
                  confirmDeleteId={confirmDeleteId}
                  deletingId={deletingId}
                  actionMenuId={actionMenuId}
                  reactionPendingIds={reactionPendingIds}
                  onOpenChannel={onOpenChannel ? (creator) => { void onClose().then(() => onOpenChannel(creator)); } : undefined}
                  onHelpful={(c) => void handleHelpful(c)}
                  onReply={handleReply}
                  onTogglePin={isVideoOwner ? (c) => void handleTogglePin(c) : undefined}
                  onToggleActionMenu={(id) => setActionMenuId((cur) => (cur === id ? null : id))}
                  onMuteAuthor={handleMuteAuthor}
                  onReport={(comment) => {
                    setActionMenuId(null);
                    setReportComment(comment);
                  }}
                  onRequestDelete={setConfirmDeleteId}
                  onConfirmDelete={(id) => void handleDelete(id)}
                />
              ))}
            </div>
          )}
        </div>

        {commentsEnabled === false ? (
          <div className="flex items-center justify-center gap-2 border-t border-white/[0.07] bg-white/[0.03] px-5 py-4 text-xs text-white/55">
            <MessageCircleOff className="h-4 w-4 text-white/40" />
            <span>Comments are turned off for this video.</span>
          </div>
        ) : (
          <CommentComposer
            isBanned={isBanned}
            banReason={banReason}
            composerError={composerError}
            replyTo={replyTo}
            text={text}
            posting={posting}
            inputRef={inputRef}
            onTextChange={(val) => {
              setText(val);
              if (composerError) setComposerError(null);
            }}
            onCancelReply={() => {
              if (!replyTo) return;
              setReplyTo(null);
              setText((current) => current.replace(`@${replyTo.author.display_name} `, ''));
            }}
            onSubmit={(e) => void handleSubmit(e)}
          />
        )}
      </section>

      {reportComment && (
        <SafetyReportDialog
          open
          target={{
            type: 'comment',
            id: reportComment.id,
            ownerId: reportComment.user_id,
            parentId: videoId,
          }}
          source="comment_menu"
          title="this comment"
          onClose={() => setReportComment(null)}
        />
      )}
    </div>,
    document.body,
  );
}
