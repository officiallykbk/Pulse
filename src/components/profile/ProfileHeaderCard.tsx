import { Crown, Mail } from 'lucide-react';
import { GeneratedAvatar } from '@/components/GeneratedAvatar';
import { VerifiedBadge } from '@/components/VerifiedBadge';
import { APP_IDENTITY } from '@/config/appIdentity';
import type { Profile, UserTier } from '@/types';

const TIER_LABELS: Record<UserTier, string> = {
  anonymous: 'Anonymous',
  free: 'Free Member',
  pro: 'Pro Member',
};

const TIER_COLORS: Record<UserTier, string> = {
  anonymous: 'text-white/50',
  free: 'text-white',
  pro: 'text-accent',
};

interface ProfileHeaderCardProps {
  profile: Profile | null;
  email: string;
  tier: UserTier;
  videoCount: number;
  followers: number;
  following: number;
}

/** Displays user avatar, display name, membership tier, bio, stats, and email. */
export function ProfileHeaderCard({
  profile,
  email,
  tier,
  videoCount,
  followers,
  following,
}: ProfileHeaderCardProps) {
  return (
    <div className="mb-4 rounded-card bg-surface-raised p-5">
      <div className="mb-4 flex items-center gap-3">
        <div className="h-14 w-14 flex-shrink-0 overflow-hidden rounded-full bg-surface-elevated">
          {profile?.avatar_url ? (
            <img src={profile.avatar_url} alt="Avatar" className="h-full w-full object-cover" />
          ) : (
            <GeneratedAvatar
              name={profile?.display_name || email.split('@')[0] || APP_IDENTITY.defaultMemberName}
              className="h-full w-full text-base"
            />
          )}
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <p className="truncate text-base font-semibold text-white">
              {profile?.display_name ?? APP_IDENTITY.defaultMemberName}
            </p>
            {profile?.is_verified && <VerifiedBadge className="h-4 w-4" />}
          </div>
          <p className={`text-sm ${TIER_COLORS[tier]}`}>
            {TIER_LABELS[tier]}
            {tier === 'pro' && <Crown className="ml-1 inline h-3.5 w-3.5" />}
          </p>
        </div>
      </div>

      {profile?.bio && (
        <p className="mb-4 text-sm leading-relaxed text-white/70">{profile.bio}</p>
      )}

      <div className="mb-4 flex items-center gap-5 text-sm">
        <div>
          <span className="font-semibold text-white">{videoCount}</span>
          <span className="ml-1 text-white/40">videos</span>
        </div>
        <div>
          <span className="font-semibold text-white">{followers}</span>
          <span className="ml-1 text-white/40">followers</span>
        </div>
        <div>
          <span className="font-semibold text-white">{following}</span>
          <span className="ml-1 text-white/40">following</span>
        </div>
      </div>

      <div className="flex items-center gap-2 rounded-lg bg-surface-elevated px-3 py-2.5">
        <Mail className="h-4 w-4 text-white/40" />
        <span className="truncate text-sm text-white/70">{email}</span>
      </div>
    </div>
  );
}
