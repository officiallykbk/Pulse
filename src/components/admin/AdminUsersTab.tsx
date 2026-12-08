import { useState } from 'react';
import { BadgeCheck, Loader2, Search, UserCheck, UserX } from 'lucide-react';
import { GeneratedAvatar } from '@/components/GeneratedAvatar';
import { isVerifiedBadgesEnabled } from '@/config/features';
import { VerifiedBadge } from '@/components/VerifiedBadge';
import type { Profile } from '@/types';

interface AdminUsersTabProps {
  profiles: Profile[];
  loading: boolean;
  searchQuery: string;
  processingUserId: string | null;
  onSearchChange: (query: string) => void;
  onBanUser: (userId: string, reason: string) => Promise<boolean>;
  onUnbanUser: (userId: string) => void;
  onToggleVerifyUser?: (userId: string, nextVerified: boolean) => void;
}

/** Moderation tab for searching user profiles and managing suspensions & verification badges. */
export function AdminUsersTab({
  profiles,
  loading,
  searchQuery,
  processingUserId,
  onSearchChange,
  onBanUser,
  onUnbanUser,
  onToggleVerifyUser,
}: AdminUsersTabProps) {
  const [banningUserId, setBanningUserId] = useState<string | null>(null);
  const [banReason, setBanReason] = useState('');

  const handleConfirmBan = async (userId: string) => {
    const ok = await onBanUser(userId, banReason);
    if (ok) {
      setBanningUserId(null);
      setBanReason('');
    }
  };

  return (
    <div className="mt-6 space-y-4">
      <div className="relative">
        <Search className="absolute left-3 top-2.5 h-4 w-4 text-white/40" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search user by display name..."
          className="w-full rounded-xl bg-surface-raised py-2 pl-9 pr-4 text-xs text-white placeholder-white/30 outline-none ring-1 ring-white/10 focus:ring-accent"
        />
      </div>

      {loading ? (
        <div className="flex h-32 items-center justify-center rounded-2xl bg-surface-raised">
          <Loader2 className="h-5 w-5 animate-spin text-white/40" />
        </div>
      ) : profiles.length === 0 ? (
        <div className="rounded-2xl border border-white/5 bg-surface-raised p-8 text-center text-white/40">
          No users found.
        </div>
      ) : (
        profiles.map((profile) => (
          <div
            key={profile.id}
            className="rounded-xl border border-white/5 bg-surface-raised p-3.5"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <GeneratedAvatar
                  name={profile.display_name || 'Pulse Member'}
                  className="h-9 w-9 text-xs"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-xs font-semibold text-white">
                      {profile.display_name || 'Unnamed User'}
                    </p>
                    {profile.is_verified && <VerifiedBadge className="h-3.5 w-3.5" />}
                    {profile.is_banned ? (
                      <span className="rounded bg-error/20 px-1.5 py-0.5 text-[9px] font-bold text-error">
                        BANNED
                      </span>
                    ) : (
                      <span className="rounded bg-success/20 px-1.5 py-0.5 text-[9px] font-bold text-success">
                        ACTIVE
                      </span>
                    )}
                  </div>
                  <p className="truncate text-[10px] text-white/40">
                    ID: {profile.id.slice(0, 8)}... • Tier: {profile.tier} • Role: {profile.role || 'user'}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {isVerifiedBadgesEnabled() && !profile.is_banned && onToggleVerifyUser && (
                  <button
                    type="button"
                    onClick={() => onToggleVerifyUser(profile.id, !profile.is_verified)}
                    disabled={processingUserId === profile.id}
                    className={`flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-40 ${
                      profile.is_verified
                        ? 'bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
                        : 'bg-surface-elevated text-white/70 hover:text-white'
                    }`}
                  >
                    <BadgeCheck className="h-3.5 w-3.5" />
                    {profile.is_verified ? 'Verified' : 'Verify'}
                  </button>
                )}
                {profile.is_banned ? (
                  <button
                    onClick={() => onUnbanUser(profile.id)}
                    disabled={processingUserId === profile.id}
                    className="flex items-center gap-1.5 rounded-lg bg-surface-elevated px-3 py-1.5 text-xs font-medium text-success hover:bg-success/15 disabled:opacity-40"
                  >
                    <UserCheck className="h-3.5 w-3.5" />
                    Unban
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      setBanningUserId(profile.id);
                      setBanReason('');
                    }}
                    disabled={processingUserId === profile.id}
                    className="flex items-center gap-1.5 rounded-lg bg-error/15 px-3 py-1.5 text-xs font-medium text-error hover:bg-error/25 disabled:opacity-40"
                  >
                    <UserX className="h-3.5 w-3.5" />
                    Ban
                  </button>
                )}
              </div>
            </div>

            {profile.is_banned && profile.ban_reason && (
              <div className="mt-2 rounded-lg bg-black/40 px-2.5 py-1.5 text-[11px] text-error/80">
                Ban reason: {profile.ban_reason}
              </div>
            )}

            {banningUserId === profile.id && (
              <div className="mt-3 rounded-lg border border-error/20 bg-black/50 p-2.5">
                <label className="block text-xs font-semibold text-error">Reason for Suspension</label>
                <input
                  type="text"
                  value={banReason}
                  onChange={(e) => setBanReason(e.target.value)}
                  placeholder="e.g. Spreading spam, abusive comments"
                  className="mt-1 w-full rounded bg-surface-raised px-2.5 py-1.5 text-xs text-white placeholder-white/30 outline-none ring-1 ring-white/10 focus:ring-error"
                />
                <div className="mt-2 flex justify-end gap-2">
                  <button
                    onClick={() => setBanningUserId(null)}
                    className="px-2.5 py-1 text-xs text-white/50 hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => handleConfirmBan(profile.id)}
                    className="rounded bg-error px-2.5 py-1 text-xs font-semibold text-white hover:bg-error/90"
                  >
                    Confirm Ban
                  </button>
                </div>
              </div>
            )}
          </div>
        ))
      )}
    </div>
  );
}
