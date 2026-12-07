import { ExternalLink, Gift, Plus, UserCheck } from 'lucide-react';
import { GeneratedAvatar } from '@/components/GeneratedAvatar';
import { VerifiedBadge } from '@/components/VerifiedBadge';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import { safeOpenClickThrough } from '@/services/adMediation';
import { formatCompactCount } from './channelUtils';

interface ChannelProfileInfoProps {
  displayName: string;
  avatarUrl: string | null;
  bio?: string | null;
  externalUrl?: string | null;
  tipsEnabled?: boolean;
  isVerified?: boolean;
  followingCount: number;
  followerCount: number;
  totalLikes: number;
  isOwnChannel: boolean;
  following: boolean;
  followBusy: boolean;
  onFollowAction: () => void;
  onTipCreator?: () => void;
  onOpenOwnProfile?: () => void;
}

function formatExternalLinkLabel(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'wa.me' || host.endsWith('whatsapp.com')) return 'Chat on WhatsApp';
    return host;
  } catch {
    return 'Visit link';
  }
}

/** Creator avatar, display name, follower stats, bio, link-in-bio, and follow/dash actions. */
export function ChannelProfileInfo({
  displayName,
  avatarUrl,
  bio,
  externalUrl,
  tipsEnabled = false,
  isVerified = false,
  followingCount,
  followerCount,
  totalLikes,
  isOwnChannel,
  following,
  followBusy,
  onFollowAction,
  onTipCreator,
  onOpenOwnProfile,
}: ChannelProfileInfoProps) {
  const safeBioUrl = externalUrl?.trim().startsWith('https://') ? externalUrl.trim() : null;
  return (
    <div className="flex flex-col items-center text-center">
      <div className="relative mb-3 h-24 w-24 overflow-hidden rounded-full ring-2 ring-white/15 shadow-xl">
        {avatarUrl ? (
          <img
            src={resolveMediaUrl(avatarUrl)}
            alt={displayName}
            className="h-full w-full object-cover"
          />
        ) : (
          <GeneratedAvatar
            name={displayName}
            className="h-full w-full text-2xl"
          />
        )}
      </div>

      <h2 className="inline-flex items-center gap-1.5 text-lg font-bold text-white">
        <span>{displayName}</span>
        {isVerified && <VerifiedBadge className="h-4 w-4" />}
      </h2>
      <p className="mt-0.5 text-xs font-medium text-white/45">@{displayName}</p>

      {/* Stats Row */}
      <div className="mt-5 flex items-center justify-center gap-7">
        <div className="flex flex-col items-center">
          <span className="text-base font-bold tabular-nums text-white">
            {formatCompactCount(followingCount)}
          </span>
          <span className="text-[11px] text-white/45">Following</span>
        </div>
        <div className="h-4 w-px bg-white/10" />
        <div className="flex flex-col items-center">
          <span className="text-base font-bold tabular-nums text-white" data-testid="channel-follower-count">
            {formatCompactCount(followerCount)}
          </span>
          <span className="text-[11px] text-white/45">Followers</span>
        </div>
        <div className="h-4 w-px bg-white/10" />
        <div className="flex flex-col items-center">
          <span className="text-base font-bold tabular-nums text-white">
            {formatCompactCount(totalLikes)}
          </span>
          <span className="text-[11px] text-white/45">Likes</span>
        </div>
      </div>

      {/* Primary Action Button */}
      <div className="mt-5 flex w-full max-w-xs items-center justify-center gap-2">
        {isOwnChannel ? (
          <button
            type="button"
            onClick={onOpenOwnProfile}
            className="flex h-11 flex-1 items-center justify-center gap-2 rounded-full border border-white/15 bg-surface-raised px-6 text-sm font-semibold text-white transition hover:bg-surface-elevated active:scale-95"
          >
            Manage Your Profile
          </button>
        ) : (
          <button
            type="button"
            onClick={onFollowAction}
            disabled={followBusy}
            aria-label={following ? `Unfollow @${displayName}` : `Follow @${displayName}`}
            className={`flex h-11 flex-1 items-center justify-center gap-2 rounded-full px-6 text-sm font-semibold transition active:scale-95 disabled:opacity-60 ${
              following
                ? 'border border-white/20 bg-surface-elevated text-white hover:bg-white/10'
                : 'bg-accent text-white shadow-lg shadow-accent/25 hover:bg-accent-hover'
            }`}
          >
            {following ? (
              <>
                <UserCheck className="h-4 w-4" />
                <span>Following</span>
              </>
            ) : (
              <>
                <Plus className="h-4 w-4" strokeWidth={2.5} />
                <span>Follow</span>
              </>
            )}
          </button>
        )}
        {!isOwnChannel && tipsEnabled && onTipCreator && (
          <button
            type="button"
            onClick={onTipCreator}
            aria-label={`Dash @${displayName}`}
            className="flex h-11 items-center justify-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-500/15 px-4 text-sm font-semibold text-amber-300 transition hover:bg-amber-500/25 active:scale-95"
          >
            <Gift className="h-4 w-4" />
            <span>Dash</span>
          </button>
        )}
      </div>

      {/* Bio */}
      {bio && (
        <p className="mt-4 max-w-xs text-center text-xs leading-relaxed text-white/70">
          {bio}
        </p>
      )}

      {safeBioUrl && (
        <button
          type="button"
          onClick={() => safeOpenClickThrough(safeBioUrl)}
          className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-surface-raised px-3.5 py-1.5 text-xs font-semibold text-accent transition hover:bg-surface-elevated"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          <span>{formatExternalLinkLabel(safeBioUrl)}</span>
        </button>
      )}
    </div>
  );
}
