import { GeneratedAvatar } from '@/components/GeneratedAvatar';
import type { CommentWithAuthor } from '@/hooks/useComments';

/** Renders a comment author's avatar with fallback to GeneratedAvatar. */
export function CommentAvatar({ comment, compact = false }: { comment: CommentWithAuthor; compact?: boolean }) {
  const sizeClass = compact ? 'h-7 w-7 text-[10px]' : 'h-9 w-9 text-[11px]';
  return (
    <div className={`relative shrink-0 ${compact ? 'h-7 w-7' : 'h-9 w-9'}`}>
      <GeneratedAvatar name={comment.author.display_name} className={sizeClass} />
      {comment.author.avatar_url && (
        <img
          src={comment.author.avatar_url}
          alt=""
          className={`absolute inset-0 rounded-full object-cover ring-1 ring-white/10 ${compact ? 'h-7 w-7' : 'h-9 w-9'}`}
          onError={(event) => {
            event.currentTarget.style.display = 'none';
          }}
        />
      )}
    </div>
  );
}

/** Loading placeholder row for the comments list. */
export function CommentSkeleton() {
  return (
    <div className="flex animate-pulse gap-3 py-4" aria-hidden="true">
      <div className="h-10 w-10 shrink-0 rounded-full bg-white/[0.08]" />
      <div className="flex-1 space-y-2 pt-1">
        <div className="flex items-center gap-2">
          <div className="h-3 w-24 rounded-full bg-white/[0.08]" />
          <div className="h-2.5 w-12 rounded-full bg-white/[0.06]" />
        </div>
        <div className="h-3 w-11/12 rounded-full bg-white/[0.07]" />
        <div className="h-3 w-2/3 rounded-full bg-white/[0.07]" />
      </div>
    </div>
  );
}
