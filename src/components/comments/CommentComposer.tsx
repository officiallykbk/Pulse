import type { RefObject } from 'react';
import { AlertCircle, Loader2, Send, X } from 'lucide-react';
import type { CommentWithAuthor } from '@/hooks/useComments';

interface CommentComposerProps {
  isBanned: boolean;
  banReason: string | null;
  composerError: string | null;
  replyTo: CommentWithAuthor | null;
  text: string;
  posting: boolean;
  inputRef: RefObject<HTMLTextAreaElement>;
  onTextChange: (value: string) => void;
  onCancelReply: () => void;
  onSubmit: (event: React.FormEvent) => void;
}

/** Footer composer for writing top-level comments and threaded replies, or showing ban state. */
export function CommentComposer({
  isBanned,
  banReason,
  composerError,
  replyTo,
  text,
  posting,
  inputRef,
  onTextChange,
  onCancelReply,
  onSubmit,
}: CommentComposerProps) {
  return (
    <footer
      className="border-t border-white/[0.08] bg-[#101010] px-5 pb-3 pt-3 md:px-6 md:pt-4"
      style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
    >
      {isBanned ? (
        <div className="flex items-center gap-2 rounded-xl bg-error/15 px-3 py-2.5 text-xs text-error">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>
            Account suspended: {banReason || 'Commenting is restricted for your account.'}
          </span>
        </div>
      ) : (
        <>
          {composerError && (
            <div role="alert" aria-live="assertive" className="mb-2 flex items-center gap-2 rounded-xl bg-error/10 px-3 py-2 text-xs text-error">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              {composerError}
            </div>
          )}
          <form onSubmit={onSubmit} className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              {replyTo && (
                <div className="mb-2 flex items-center justify-between rounded-lg border border-accent/20 bg-accent/[0.07] px-3 py-2 text-xs text-white/65">
                  <span>Replying to <strong className="font-semibold text-white">{replyTo.author.display_name}</strong></span>
                  <button
                    type="button"
                    onClick={onCancelReply}
                    aria-label="Cancel reply"
                    className="rounded p-1 text-white/45 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
              <div className="rounded-2xl bg-[#1a1a1a] px-3.5 py-2.5 ring-1 ring-white/10 transition focus-within:ring-accent/60">
                <textarea
                  ref={inputRef}
                  value={text}
                  onChange={(event) => onTextChange(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }}
                  maxLength={500}
                  rows={1}
                  aria-invalid={Boolean(composerError)}
                  placeholder="Share your take…"
                  aria-label="Write a comment"
                  aria-describedby="comment-composer-hint"
                  className="block max-h-28 min-h-6 w-full resize-none bg-transparent text-sm leading-6 text-white outline-none placeholder:text-white/35"
                />
                <div className="mt-1 flex items-center justify-between gap-3">
                  <span id="comment-composer-hint" className="truncate text-[10px] text-white/35">
                    Keep it kind. Press Ctrl/⌘ + Enter to post.
                  </span>
                  {text.length >= 400 && (
                    <span className={`text-[10px] ${text.length >= 480 ? 'text-warning' : 'text-white/30'}`}>
                      {text.length}/500
                    </span>
                  )}
                </div>
              </div>
            </div>
            <button
              type="submit"
              disabled={posting || !text.trim()}
              aria-label={posting ? 'Posting comment' : 'Post comment'}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-white shadow-lg shadow-accent/20 transition hover:bg-accent-hover active:scale-90 disabled:cursor-not-allowed disabled:opacity-30 disabled:shadow-none"
            >
              {posting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </button>
          </form>
        </>
      )}
    </footer>
  );
}
