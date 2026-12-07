import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck, Gift, Heart, Loader2, LogIn, MessageCircle, ShieldAlert, UserPlus } from 'lucide-react';
import { GeneratedAvatar } from '@/components/GeneratedAvatar';
import type { CreatorPreview } from '@/components/CreatorChannelScreen';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import {
  getNotifications,
  markNotificationsRead,
} from '@/services/notificationsService';
import type { NotificationItem, NotificationType } from '@/types';

interface NotificationsScreenProps {
  signedIn: boolean;
  onSignIn: () => void;
  onOpenVideo: (videoId: string) => void;
  onOpenChannel: (creator: CreatorPreview) => void;
  onUnreadCountChange?: (count: number) => void;
}

type InboxFilter = 'all' | 'comments' | 'social' | 'tips';

function describeAction(item: NotificationItem): string {
  switch (item.type) {
    case 'like': return 'liked your reel';
    case 'comment': return 'commented on your reel';
    case 'reply': return 'replied to your comment';
    case 'follow': return 'started following you';
    case 'tip': return item.actor_id ? 'sent you a Dash' : 'sent a payout update';
    case 'moderation':
      return item.preview_text?.startsWith('Payout') ? 'updated your payout request' : 'updated your video status';
  }
}

function ActionIcon({ type }: { type: NotificationType }) {
  switch (type) {
    case 'like': return <Heart className="h-3.5 w-3.5 fill-accent text-accent" />;
    case 'comment':
    case 'reply': return <MessageCircle className="h-3.5 w-3.5 text-sky-400" />;
    case 'follow': return <UserPlus className="h-3.5 w-3.5 text-emerald-400" />;
    case 'tip': return <Gift className="h-3.5 w-3.5 text-amber-400" />;
    case 'moderation': return <ShieldAlert className="h-3.5 w-3.5 text-error" />;
  }
}

/** Activity Inbox displaying likes, comments, replies, follows, and verified MoMo Dash tips. */
export function NotificationsScreen({
  signedIn,
  onSignIn,
  onOpenVideo,
  onOpenChannel,
  onUnreadCountChange,
}: NotificationsScreenProps) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<InboxFilter>('all');

  const loadInbox = useCallback(async () => {
    if (!signedIn) return;
    setLoading(true);
    setError(null);
    try {
      const data = await getNotifications(50);
      setItems(data);
      const unread = data.filter((i) => !i.is_read).length;
      onUnreadCountChange?.(unread);
    } catch (err) {
      setItems([]);
      setError(err instanceof Error ? err.message : 'Could not load notifications');
    } finally {
      setLoading(false);
    }
  }, [signedIn, onUnreadCountChange]);

  useEffect(() => {
    void loadInbox();
  }, [loadInbox]);

  if (!signedIn) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-black px-6 pb-24 text-center">
        <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-surface-raised">
          <Bell className="h-8 w-8 text-white/40" />
        </div>
        <h2 className="mb-2 text-lg font-semibold text-white">Activity Inbox</h2>
        <p className="mb-6 max-w-xs text-sm text-white/50">
          Sign in to see likes, comment replies, new followers, and supporter Dashes.
        </p>
        <button
          type="button"
          onClick={onSignIn}
          className="flex items-center gap-2 rounded-full bg-accent px-6 py-3 font-semibold text-white transition-colors active:bg-accent-hover"
        >
          <LogIn className="h-5 w-5" />
          Sign In
        </button>
      </div>
    );
  }

  const handleMarkAllRead = async () => {
    setItems((prev) => prev.map((item) => ({ ...item, is_read: true })));
    onUnreadCountChange?.(0);
    await markNotificationsRead();
  };

  const handleTapItem = async (item: NotificationItem) => {
    if (!item.is_read) {
      setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, is_read: true } : n)));
      const nextUnread = items.filter((n) => !n.is_read && n.id !== item.id).length;
      onUnreadCountChange?.(nextUnread);
      void markNotificationsRead([item.id]);
    }
    if (item.video_id) {
      onOpenVideo(item.video_id);
    } else if (item.actor_id) {
      onOpenChannel({
        id: item.actor_id,
        display_name: item.actor?.display_name ?? null,
        avatar_url: item.actor?.avatar_url ?? null,
      });
    }
  };

  const filtered = items.filter((item) => {
    if (filter === 'comments') return item.type === 'comment' || item.type === 'reply';
    if (filter === 'social') return item.type === 'like' || item.type === 'follow';
    if (filter === 'tips') return item.type === 'tip';
    return true;
  });

  const hasUnread = items.some((i) => !i.is_read);

  return (
    <div
      className="h-full overflow-y-auto overscroll-y-contain bg-black px-4 pb-24 text-white"
      style={{ paddingTop: 'max(1.5rem, env(safe-area-inset-top))' }}
    >
      <div className="mx-auto max-w-md">
        <div className="mb-4 flex items-center justify-between">
          <h1 className="text-2xl font-bold text-white">Inbox</h1>
          {hasUnread && (
            <button
              type="button"
              onClick={() => void handleMarkAllRead()}
              className="flex items-center gap-1 rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold text-white/80 hover:bg-white/15"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              Mark all read
            </button>
          )}
        </div>

        <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
          {([
            { id: 'all', label: 'All' },
            { id: 'comments', label: 'Comments' },
            { id: 'social', label: 'Likes & Follows' },
            { id: 'tips', label: 'Dashes' },
          ] as const).map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => setFilter(chip.id)}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                filter === chip.id ? 'bg-accent text-white' : 'bg-surface-raised text-white/60 hover:text-white'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-7 w-7 animate-spin text-accent" />
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-error/25 bg-error/10 p-6 text-center">
            <p className="text-sm font-semibold text-white">Couldn’t load Inbox</p>
            <p className="mt-1 text-xs text-white/55">{error}</p>
            <button
              type="button"
              onClick={() => void loadInbox()}
              className="mt-4 rounded-full bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/15"
            >
              Try again
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl bg-surface-raised p-8 text-center">
            <Bell className="mx-auto mb-2 h-8 w-8 text-white/20" />
            <p className="text-sm font-semibold text-white">No activity yet</p>
            <p className="mt-1 text-xs text-white/45">
              Likes, replies, new followers, and supporter Dashes will appear here.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map((item) => {
              const actorName =
                item.actor?.display_name?.trim() ||
                (item.actor_id ? 'Pulse member' : 'Pulse');
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void handleTapItem(item)}
                  className={`flex w-full items-start gap-3 rounded-xl p-3 text-left transition-colors ${
                    item.is_read ? 'bg-surface-raised/60 hover:bg-surface-raised' : 'border border-accent/25 bg-surface-raised'
                  }`}
                >
                  <div className="relative h-10 w-10 shrink-0">
                    {item.actor?.avatar_url ? (
                      <img
                        src={resolveMediaUrl(item.actor.avatar_url)}
                        alt={actorName}
                        className="h-10 w-10 rounded-full object-cover"
                      />
                    ) : (
                      <GeneratedAvatar name={actorName} className="h-10 w-10 text-xs" />
                    )}
                    <span className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black ring-1 ring-white/10">
                      <ActionIcon type={item.type} />
                    </span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs leading-5 text-white/85">
                      <strong className="font-semibold text-white">{actorName}</strong> {describeAction(item)}
                    </p>
                    {item.preview_text && (
                      <p className="mt-0.5 truncate text-xs text-white/50">{item.preview_text}</p>
                    )}
                    <p className="mt-1 text-[10px] text-white/35">
                      {new Date(item.created_at).toLocaleDateString()}
                    </p>
                  </div>
                  {!item.is_read && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-accent" />}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
