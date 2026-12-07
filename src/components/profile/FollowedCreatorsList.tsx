import type { CreatorPreview } from '@/components/CreatorChannelScreen';
import { GeneratedAvatar } from '@/components/GeneratedAvatar';
import { VerifiedBadge } from '@/components/VerifiedBadge';
import { APP_IDENTITY } from '@/config/appIdentity';

export interface FollowedCreator {
  id: string;
  display_name: string | null;
  avatar_url: string | null;
  is_verified?: boolean;
}

interface FollowedCreatorsListProps {
  creators: FollowedCreator[];
  onOpenChannel?: (creator: CreatorPreview) => void;
  onUnfollow: (creatorId: string) => void;
}

/** Displays the list of creators the current user follows with unfollow actions. */
export function FollowedCreatorsList({
  creators,
  onOpenChannel,
  onUnfollow,
}: FollowedCreatorsListProps) {
  return (
    <div className="space-y-2">
      {creators.map((c) => (
        <div key={c.id} className="flex items-center gap-3 rounded-lg bg-surface-elevated p-2">
          <button
            type="button"
            onClick={() => onOpenChannel?.(c)}
            className="flex min-w-0 flex-1 items-center gap-3 text-left transition-opacity hover:opacity-85"
          >
            <div className="h-10 w-10 flex-shrink-0 overflow-hidden rounded-full bg-black">
              {c.avatar_url ? (
                <img src={c.avatar_url} alt={c.display_name ?? 'Creator'} className="h-full w-full object-cover" />
              ) : (
                <GeneratedAvatar name={c.display_name || APP_IDENTITY.defaultMemberName} className="h-full w-full text-sm" />
              )}
            </div>
            <span className="flex min-w-0 flex-1 items-center gap-1 text-sm font-medium text-white">
              <span className="truncate">{c.display_name || APP_IDENTITY.defaultMemberName}</span>
              {c.is_verified && <VerifiedBadge />}
            </span>
          </button>
          <button
            onClick={() => onUnfollow(c.id)}
            className="rounded-full border border-white/15 px-3 py-1.5 text-xs font-medium text-white/70 transition-colors active:text-white"
          >
            Following
          </button>
        </div>
      ))}
    </div>
  );
}
