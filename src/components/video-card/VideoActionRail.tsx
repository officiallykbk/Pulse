import { memo } from 'react';
import { Bookmark, Check, Gift, Heart, MessageCircle, Plus, Send } from 'lucide-react';
import { GeneratedAvatar } from '@/components/GeneratedAvatar';

function formatCount(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1).replace('.0', '')}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1).replace('.0', '')}K`;
  return String(n);
}

interface VideoActionRailProps {
  creatorName: string;
  uploaderId?: string | null;
  uploaderDisplayName?: string | null;
  uploaderAvatarUrl?: string | null;
  following: boolean;
  followBusy: boolean;
  liked: boolean;
  likeCount: number;
  commentCount: number;
  saved: boolean;
  savingVideo: boolean;
  shareCount: number;
  onOpenChannel: () => void;
  onFollowClick: () => void;
  onLikeClick: () => void;
  onCommentClick: () => void;
  onSaveClick: () => void;
  onOptionsClick: () => void;
  onTipClick?: () => void;
}

const ACTION_BUTTON_CLASS =
  'video-action-button group flex min-h-12 w-12 flex-col items-center justify-center gap-0.5 text-white active:scale-90 disabled:opacity-50';
const ACTION_ICON_CLASS =
  'video-action-icon h-8 w-8 transition-transform group-active:scale-90 [filter:drop-shadow(0_1px_3px_rgba(0,0,0,0.95))]';
const ACTION_COUNT_CLASS =
  'video-action-count min-h-3.5 text-[11px] font-semibold leading-3.5 text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.95)]';

/** Right-hand vertical rail with creator follow, like, comment, save, and share controls. */
export const VideoActionRail = memo(function VideoActionRail({
  creatorName,
  uploaderId,
  uploaderDisplayName,
  uploaderAvatarUrl,
  following,
  followBusy,
  liked,
  likeCount,
  commentCount,
  saved,
  savingVideo,
  shareCount,
  onOpenChannel,
  onFollowClick,
  onLikeClick,
  onCommentClick,
  onSaveClick,
  onOptionsClick,
  onTipClick,
}: VideoActionRailProps) {
  return (
    <div
      className="video-action-rail absolute right-1.5 z-20 flex flex-col items-center gap-1.5 sm:right-2 sm:gap-2"
      aria-label="Video actions"
    >
      <div className="video-creator-action relative mb-1 flex h-14 w-14 items-center justify-center">
        <button
          type="button"
          onClick={onOpenChannel}
          aria-label={`Visit @${creatorName}'s channel`}
          className="flex h-12 w-12 items-center justify-center rounded-full transition-transform active:scale-95"
        >
          {uploaderAvatarUrl ? (
            <img
              src={uploaderAvatarUrl}
              alt=""
              className="video-creator-avatar h-12 w-12 rounded-full border border-white/70 object-cover shadow-[0_2px_8px_rgba(0,0,0,0.65)]"
            />
          ) : (
            <GeneratedAvatar
              name={uploaderDisplayName || 'Pulse creator'}
              className="video-creator-avatar h-12 w-12 border border-white/70 text-xs shadow-[0_2px_8px_rgba(0,0,0,0.65)]"
            />
          )}
        </button>

        {uploaderId && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onFollowClick();
            }}
            disabled={followBusy}
            aria-label={following ? `Unfollow @${creatorName}` : `Follow @${creatorName}`}
            className={`absolute bottom-0 left-1/2 z-10 flex h-5 w-5 -translate-x-1/2 items-center justify-center rounded-full border-2 border-black text-white shadow-md transition-transform active:scale-90 disabled:opacity-60 ${
              following ? 'bg-white' : 'bg-accent hover:bg-accent-hover'
            }`}
          >
            {following ? <Check className="h-3 w-3 text-black" strokeWidth={3} /> : <Plus className="h-3 w-3" strokeWidth={3} />}
          </button>
        )}
      </div>

      <button
        onClick={onLikeClick}
        aria-label={liked ? `Unlike video, ${formatCount(likeCount)} likes` : `Like video, ${formatCount(likeCount)} likes`}
        className={ACTION_BUTTON_CLASS}
      >
        <Heart className={`${ACTION_ICON_CLASS} ${liked ? 'scale-110 fill-accent text-accent' : 'text-white'}`} strokeWidth={2.1} />
        <span className={ACTION_COUNT_CLASS}>{formatCount(likeCount)}</span>
      </button>

      <button
        onClick={onCommentClick}
        aria-label={`Open comments, ${formatCount(commentCount)} comments`}
        className={ACTION_BUTTON_CLASS}
      >
        <MessageCircle className={`${ACTION_ICON_CLASS} fill-white text-white`} strokeWidth={1.8} />
        <span className={ACTION_COUNT_CLASS}>{formatCount(commentCount)}</span>
      </button>

      <button
        onClick={onSaveClick}
        disabled={savingVideo}
        aria-label={saved ? 'Remove from Saved' : 'Save video'}
        aria-pressed={saved}
        className={ACTION_BUTTON_CLASS}
      >
        <Bookmark className={`${ACTION_ICON_CLASS} ${saved ? 'fill-white text-white' : 'text-white'}`} strokeWidth={2} />
        <span className={ACTION_COUNT_CLASS}>{saved ? 'Saved' : 'Save'}</span>
      </button>

      {uploaderId && onTipClick && (
        <button
          type="button"
          onClick={onTipClick}
          aria-label={`Dash @${creatorName}`}
          className={ACTION_BUTTON_CLASS}
        >
          <Gift className={`${ACTION_ICON_CLASS} text-amber-300`} strokeWidth={2} />
          <span className={ACTION_COUNT_CLASS}>Dash</span>
        </button>
      )}

      <button
        onClick={onOptionsClick}
        aria-label={`Share video, ${formatCount(shareCount)} shares`}
        className={ACTION_BUTTON_CLASS}
      >
        <Send className={`${ACTION_ICON_CLASS} fill-white text-white`} strokeWidth={1.8} />
        <span className={ACTION_COUNT_CLASS}>{formatCount(shareCount)}</span>
      </button>
    </div>
  );
});
