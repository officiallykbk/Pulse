import { accountSupabase, supabase } from '@/services/supabase';
import type { NotificationItem } from '@/types';

function getClient() {
  return accountSupabase || supabase;
}

export async function getUnreadNotificationCount(): Promise<number> {
  try {
    const client = getClient();
    const { data, error } = await client.rpc('get_unread_notification_count');
    if (error) return 0;
    return Math.max(0, Number(data ?? 0));
  } catch {
    return 0;
  }
}

export async function getNotifications(limit = 50): Promise<NotificationItem[]> {
  const client = getClient();
  const { data, error } = await client
    .from('notifications')
    .select('id, recipient_id, actor_id, type, video_id, comment_id, preview_text, is_read, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error || !data) {
    throw new Error(error?.message || 'Could not load notifications');
  }

  const rows = data as NotificationItem[];
  const actorIds = [...new Set(rows.map((r) => r.actor_id).filter(Boolean))] as string[];
  const actorMap = new Map<string, { id: string; display_name: string | null; avatar_url: string | null }>();

  if (actorIds.length > 0) {
    const { data: profiles } = await supabase
      .from('profiles')
      .select('id, display_name, avatar_url')
      .in('id', actorIds);
    (profiles ?? []).forEach((p) => actorMap.set(p.id, p));
  }

  return rows.map((row) => ({
    ...row,
    actor: row.actor_id ? actorMap.get(row.actor_id) ?? null : null,
  }));
}

export async function markNotificationsRead(ids?: string[]): Promise<void> {
  try {
    const client = getClient();
    await client.rpc('mark_notifications_read', { p_ids: ids ?? null });
  } catch {
    // Non-blocking
  }
}
