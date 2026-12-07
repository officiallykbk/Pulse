import { useCallback, useEffect, useState } from 'react';
import { Loader2, UserX } from 'lucide-react';
import { toast } from 'sonner';
import { GeneratedAvatar } from '@/components/GeneratedAvatar';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import { getBlockedAccounts, unblockUser, type BlockedAccount } from '@/services/userBlocksService';

interface BlockedAccountsSectionProps {
  signedIn: boolean;
}

export function BlockedAccountsSection({ signedIn }: BlockedAccountsSectionProps) {
  const [expanded, setExpanded] = useState(false);
  const [accounts, setAccounts] = useState<BlockedAccount[]>([]);
  const [loading, setLoading] = useState(false);
  const [unblockingId, setUnblockingId] = useState<string | null>(null);

  const loadBlocked = useCallback(async () => {
    setLoading(true);
    try {
      setAccounts(await getBlockedAccounts());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (signedIn && expanded) {
      void loadBlocked();
    }
  }, [signedIn, expanded, loadBlocked]);

  if (!signedIn) return null;

  const handleUnblock = async (blockedId: string, label: string) => {
    setUnblockingId(blockedId);
    try {
      await unblockUser(blockedId);
      setAccounts((prev) => prev.filter((item) => item.blocked_id !== blockedId));
      toast.success(`Unblocked ${label}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not unblock account');
    } finally {
      setUnblockingId(null);
    }
  };

  return (
    <div className="mb-6 overflow-hidden rounded-card bg-surface-raised">
      <button
        type="button"
        onClick={() => setExpanded((open) => !open)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between px-4 py-4 text-left transition-colors active:bg-surface-elevated"
      >
        <div className="flex items-center gap-3">
          <UserX className="h-5 w-5 text-white/60" />
          <div>
            <p className="text-sm font-medium text-white">Blocked accounts</p>
            <p className="text-xs text-white/40">Manage creators hidden from your feed and comments</p>
          </div>
        </div>
        <span className="text-xs font-semibold text-white/45">{expanded ? 'Hide' : 'View'}</span>
      </button>

      {expanded && (
        <div className="border-t border-white/[0.06] px-4 py-3">
          {loading ? (
            <div className="flex items-center justify-center py-4">
              <Loader2 className="h-4 w-4 animate-spin text-white/40" />
            </div>
          ) : accounts.length === 0 ? (
            <p className="py-2 text-xs text-white/45">You haven’t blocked any accounts.</p>
          ) : (
            <div className="space-y-2.5">
              {accounts.map((acc) => {
                const label = acc.display_name?.trim() || `User ${acc.blocked_id.slice(0, 6)}`;
                const busy = unblockingId === acc.blocked_id;
                return (
                  <div key={acc.blocked_id} className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      {acc.avatar_url ? (
                        <img
                          src={resolveMediaUrl(acc.avatar_url)}
                          alt={label}
                          className="h-8 w-8 rounded-full object-cover"
                        />
                      ) : (
                        <GeneratedAvatar name={label} className="h-8 w-8 text-[10px]" />
                      )}
                      <span className="truncate text-xs font-semibold text-white">{label}</span>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleUnblock(acc.blocked_id, label)}
                      className="shrink-0 rounded-full bg-white/10 px-3 py-1 text-[11px] font-semibold text-white/80 hover:bg-white/15 disabled:opacity-40"
                    >
                      {busy ? 'Unblocking…' : 'Unblock'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
