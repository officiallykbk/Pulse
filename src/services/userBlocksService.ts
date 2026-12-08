import { supabase } from '@/services/supabase';
import { sessionService } from '@/services/session';

export interface BlockedAccount {
  blocked_id: string;
  created_at: string;
  display_name: string | null;
  avatar_url: string | null;
}

async function getCurrentUserId(): Promise<string | null> {
  const cached = sessionService.getSnapshot().user?.id;
  if (cached) return cached;
  const { data } = await supabase.auth.getUser();
  return data?.user?.id ?? null;
}

export async function blockUser(blockedId: string): Promise<void> {
  const uid = await getCurrentUserId();
  if (!uid) throw new Error('Sign in to block accounts');
  if (uid === blockedId) throw new Error('You cannot block yourself');

  const { error } = await supabase
    .from('user_blocks')
    .insert({ blocker_id: uid, blocked_id: blockedId });

  // Ignore duplicate primary key (already blocked)
  if (error && error.code !== '23505') {
    throw new Error(error.message || 'Could not block this account');
  }
}

export async function unblockUser(blockedId: string): Promise<void> {
  const uid = await getCurrentUserId();
  if (!uid) throw new Error('Sign in to manage blocked accounts');

  const { error } = await supabase
    .from('user_blocks')
    .delete()
    .eq('blocker_id', uid)
    .eq('blocked_id', blockedId);

  if (error) {
    throw new Error(error.message || 'Could not unblock this account');
  }
}

export async function getBlockedUserIds(): Promise<Set<string>> {
  try {
    const uid = await getCurrentUserId();
    if (!uid) return new Set();

    const query = supabase.from?.('user_blocks');
    if (!query || typeof query.select !== 'function') return new Set();

    const { data: rows, error } = await query
      .select('blocked_id')
      .eq('blocker_id', uid)
      .limit(500);

    if (error || !Array.isArray(rows)) return new Set();
    return new Set(
      rows
        .map((r: { blocked_id?: unknown }) => r.blocked_id)
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
    );
  } catch {
    return new Set();
  }
}

export async function getBlockedAccounts(): Promise<BlockedAccount[]> {
  const uid = await getCurrentUserId();
  if (!uid) return [];

  const { data: rows, error } = await supabase
    .from('user_blocks')
    .select('blocked_id, created_at')
    .eq('blocker_id', uid)
    .order('created_at', { ascending: false })
    .limit(100);

  if (error || !rows || rows.length === 0) return [];

  const ids = rows.map((r) => r.blocked_id);
  const profileMap = new Map<string, { display_name: string | null; avatar_url: string | null }>();

  const { data: profiles } = await supabase
    .from('profiles')
    .select('id, display_name, avatar_url')
    .in('id', ids);

  (profiles ?? []).forEach((p) => {
    profileMap.set(p.id, {
      display_name: p.display_name ?? null,
      avatar_url: p.avatar_url ?? null,
    });
  });

  return rows.map((row) => ({
    blocked_id: row.blocked_id,
    created_at: row.created_at,
    display_name: profileMap.get(row.blocked_id)?.display_name ?? null,
    avatar_url: profileMap.get(row.blocked_id)?.avatar_url ?? null,
  }));
}
