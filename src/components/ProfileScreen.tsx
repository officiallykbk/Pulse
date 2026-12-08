import { useEffect, useState } from 'react';
import {
  BarChart3,
  Crown,
  Eye,
  Film,
  Heart,
  Loader2,
  LogOut,
  Pencil,
  Settings as SettingsIcon,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { isMonetizationEnabled } from '@/config/features';
import type { CreatorPreview } from '@/components/CreatorChannelScreen';
import { useSavedVideos } from '@/hooks/useSavedVideos';
import { useWatchHistory } from '@/hooks/useWatchHistory';
import { supabase } from '@/services/supabase';
import type { Profile, UserTier, Video } from '@/types';
import { FollowedCreatorsList, type FollowedCreator } from './profile/FollowedCreatorsList';
import { ProfileGuestPrompt } from './profile/ProfileGuestPrompt';
import { ProfileHeaderCard } from './profile/ProfileHeaderCard';
import { VideoListItem } from './profile/VideoListItem';
import { CreatorVideoManageModal } from './profile/CreatorVideoManageModal';

interface ProfileScreenProps {
  active?: boolean;
  email: string | null;
  tier: UserTier;
  uploadedVideos: Video[];
  likedVideos: Video[];
  loadingVideos: boolean;
  onUpgrade: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  onOpenSettings: () => void;
  onOpenEditProfile: () => void;
  onOpenStudio?: () => void;
  refreshKey: number;
  uploadedVideoId?: string;
  onRefreshVideos?: () => Promise<unknown>;
  onPlayVideo: (video: Video, playlist?: Video[]) => void;
  onOpenChannel?: (creator: CreatorPreview) => void;
}

type ProfileTab = 'uploads' | 'likes' | 'following' | 'saved' | 'history';

/** User profile screen displaying membership status, stats, and video/creator tabs. */
export function ProfileScreen({
  active = true,
  email,
  tier,
  uploadedVideos,
  likedVideos,
  loadingVideos,
  onUpgrade,
  onSignIn,
  onSignOut,
  onOpenSettings,
  onOpenEditProfile,
  onOpenStudio,
  refreshKey,
  uploadedVideoId,
  onRefreshVideos,
  onPlayVideo,
  onOpenChannel,
}: ProfileScreenProps) {
  const [tab, setTab] = useState<ProfileTab>('uploads');
  const [refreshing, setRefreshing] = useState(false);
  const [managingVideo, setManagingVideo] = useState<Video | null>(null);
  useEffect(() => { if (uploadedVideoId) setTab('uploads'); }, [uploadedVideoId]);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [followers, setFollowers] = useState(0);
  const [following, setFollowing] = useState(0);
  const [followedCreators, setFollowedCreators] = useState<FollowedCreator[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const { savedVideos, loading: savedLoading } = useSavedVideos(userId, active);
  const { history, loading: historyLoading, clearHistory } = useWatchHistory(userId, active);

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      setUserId(user?.id ?? null);
      if (!user) {
        setProfile(null);
        setFollowers(0);
        setFollowing(0);
        return;
      }

      supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .maybeSingle()
        .then(({ data }) => setProfile(data));

      supabase
        .from('follows')
        .select('id', { count: 'exact', head: true })
        .eq('following_id', user.id)
        .then(({ count }) => setFollowers(count ?? 0));

      supabase
        .from('follows')
        .select('id', { count: 'exact', head: true })
        .eq('follower_id', user.id)
        .then(({ count }) => setFollowing(count ?? 0));

      supabase
        .from('follows')
        .select('following_id')
        .eq('follower_id', user.id)
        .then(async ({ data: followRows }) => {
          const ids = (followRows ?? []).map((r) => r.following_id);
          if (ids.length === 0) {
            setFollowedCreators([]);
            return;
          }
          const { data: profiles } = await supabase
            .from('profiles')
            .select('id, display_name, avatar_url, is_verified')
            .in('id', ids);
          setFollowedCreators(profiles ?? []);
        });
    });
  }, [refreshKey, active]);

  if (!email) {
    return <ProfileGuestPrompt onSignIn={onSignIn} onOpenSettings={onOpenSettings}
      savedVideos={savedVideos} history={history} loading={savedLoading || historyLoading} onPlayVideo={onPlayVideo} />;
  }

  const handleUnfollowCreator = async (creatorId: string) => {
    await supabase
      .from('follows')
      .delete()
      .eq('follower_id', userId)
      .eq('following_id', creatorId);
    setFollowedCreators((prev) => prev.filter((x) => x.id !== creatorId));
    setFollowing((n) => Math.max(0, n - 1));
  };

  const tabs: { id: ProfileTab; label: string }[] = [
    { id: 'uploads', label: `My Videos (${uploadedVideos.length})` },
    { id: 'likes', label: `Liked (${likedVideos.length})` },
    { id: 'following', label: `Following (${following})` },
    { id: 'saved', label: `Saved (${savedVideos.length})` },
    { id: 'history', label: `History (${history.length})` },
  ];
  const playableUploads = uploadedVideos.filter((video) => video.is_active && (!video.status || ['ready', 'published'].includes(video.status)));

  return (
    <div
      className="h-full overflow-y-auto overscroll-y-contain bg-black px-4 pb-24"
      style={{ paddingTop: 'max(2rem, env(safe-area-inset-top))' }}
    >
      <div className="mx-auto max-w-sm">
        <div className="mb-6 flex items-center justify-between">
          <h1 className="text-2xl font-bold text-white">Profile</h1>
          <div className="flex items-center gap-2">
            <button
              onClick={onOpenEditProfile}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-raised transition-colors active:bg-surface-elevated"
              aria-label="Edit profile"
            >
              <Pencil className="h-4 w-4 text-white" />
            </button>
            <button
              onClick={onOpenSettings}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-raised transition-colors active:bg-surface-elevated"
              aria-label="Settings"
            >
              <SettingsIcon className="h-4 w-4 text-white" />
            </button>
          </div>
        </div>

        <ProfileHeaderCard
          profile={profile}
          email={email}
          tier={tier}
          videoCount={uploadedVideos.length}
          followers={followers}
          following={following}
        />

        {isMonetizationEnabled() && (tier === 'pro' ? (
          <div className="mb-4 flex items-center justify-center gap-2 rounded-full bg-accent/15 py-3.5 font-semibold text-accent">
            <Crown className="h-5 w-5" />
            Pro Active — Ad-Free
          </div>
        ) : (
          <button
            onClick={onUpgrade}
            className="mb-4 flex w-full items-center justify-center gap-2 rounded-full bg-accent py-3.5 font-semibold text-white transition-colors active:bg-accent-hover"
          >
            <Crown className="h-5 w-5" />
            Upgrade to Pro
          </button>
        ))}

        {onOpenStudio && (
          <button
            type="button"
            onClick={onOpenStudio}
            className="mb-4 flex w-full items-center justify-center gap-2 rounded-full border border-white/15 bg-surface-raised py-3 text-sm font-semibold text-white transition-colors hover:bg-surface-elevated"
          >
            <BarChart3 className="h-4 w-4 text-accent" />
            {isMonetizationEnabled() ? 'Creator Studio & Earnings' : 'Creator Studio'}
          </button>
        )}

        <div className="mb-3 flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Your videos">
          {tabs.map((item) => (
            <button
              key={item.id}
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={`shrink-0 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                tab === item.id ? 'bg-surface-raised text-white' : 'text-white/40'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {tab === 'history' && (
          <p className="mb-3 rounded-lg bg-white/[0.04] px-3 py-2 text-xs leading-relaxed text-white/45">
            Resume keeps your place for continuity. Seeking can still download the media segments needed to continue.
          </p>
        )}

        {(loadingVideos || (tab === 'saved' && savedLoading) || (tab === 'history' && historyLoading)) && (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-8 w-8 animate-spin text-white/60" />
          </div>
        )}

        {!loadingVideos && tab === 'uploads' && uploadedVideos.length === 0 && (
          <div className="py-8 text-center">
            <Film className="mx-auto mb-2 h-8 w-8 text-white/15" />
            <p className="text-sm text-white/40">You haven't uploaded any videos yet</p>
          </div>
        )}

        {!loadingVideos && tab === 'likes' && likedVideos.length === 0 && (
          <div className="py-8 text-center">
            <Heart className="mx-auto mb-2 h-8 w-8 text-white/15" />
            <p className="text-sm text-white/40">Videos you like will appear here</p>
          </div>
        )}

        {!loadingVideos && tab === 'following' && followedCreators.length === 0 && (
          <div className="py-8 text-center">
            <UserIcon className="mx-auto mb-2 h-8 w-8 text-white/15" />
            <p className="text-sm text-white/40">Creators you follow will appear here</p>
          </div>
        )}

        {!loadingVideos && !savedLoading && tab === 'saved' && savedVideos.length === 0 && (
          <div className="py-8 text-center">
            <Film className="mx-auto mb-2 h-8 w-8 text-white/15" />
            <p className="text-sm text-white/40">Saved videos will appear here</p>
          </div>
        )}

        {!loadingVideos && !historyLoading && tab === 'history' && history.length === 0 && (
          <div className="py-8 text-center">
            <Eye className="mx-auto mb-2 h-8 w-8 text-white/15" />
            <p className="text-sm text-white/40">Videos you watch while signed in appear here.</p>
          </div>
        )}

        {!loadingVideos && tab === 'following' && followedCreators.length > 0 && (
          <FollowedCreatorsList
            creators={followedCreators}
            onOpenChannel={onOpenChannel}
            onUnfollow={(id) => void handleUnfollowCreator(id)}
          />
        )}

        {!loadingVideos && tab === 'uploads' && uploadedVideos.length > 0 && (
          <div className="space-y-2">
            {onRefreshVideos && <button type="button" disabled={refreshing} className="mb-2 rounded-full bg-white/10 px-3 py-2 text-xs text-white/70" onClick={async () => {
              setRefreshing(true);
              try { await onRefreshVideos(); } finally { setRefreshing(false); }
            }}>{refreshing ? 'Refreshing…' : 'Refresh status'}</button>}
            {uploadedVideos.map((v) => (
              <VideoListItem
                key={v.id}
                video={v}
                showStatus
                highlighted={v.id === uploadedVideoId}
                onPlay={playableUploads.includes(v) ? () => onPlayVideo(v, playableUploads) : undefined}
                onManage={() => setManagingVideo(v)}
              />
            ))}
          </div>
        )}

        {!loadingVideos && tab === 'likes' && likedVideos.length > 0 && (
          <div className="space-y-2">
            {likedVideos.map((v) => (
              <VideoListItem key={v.id} video={v} onPlay={() => onPlayVideo(v, likedVideos)} />
            ))}
          </div>
        )}

        {!loadingVideos && !savedLoading && tab === 'saved' && savedVideos.length > 0 && (
          <div className="space-y-2">
            {savedVideos.map((v) => (
              <VideoListItem key={v.id} video={v} onPlay={() => onPlayVideo(v, savedVideos)} />
            ))}
          </div>
        )}

        {!loadingVideos && !historyLoading && tab === 'history' && history.length > 0 && (
          <div className="space-y-2">
            <div className="mb-2 flex justify-end">
              <button
                type="button"
                onClick={async () => {
                  if (!window.confirm('Clear your watch history and resume positions?')) return;
                  const { error } = await clearHistory();
                  if (error) toast.error('Could not clear watch history. Try again.');
                  else toast.success('Watch history cleared.');
                }}
                className="flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-medium text-white/45 transition hover:bg-white/[0.06] hover:text-white/80"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear history
              </button>
            </div>
            {history.map((item) => (
              <VideoListItem
                key={item.video.id}
                video={item.video}
                resumeAt={item.completed ? 0 : item.positionSeconds}
                onPlay={() => onPlayVideo(item.video, history.map((entry) => entry.video))}
              />
            ))}
          </div>
        )}

        <button
          onClick={onSignOut}
          className="mt-6 flex w-full items-center justify-center gap-2 rounded-full border border-white/15 py-3.5 font-medium text-white/70 transition-colors active:border-white/30 active:text-white"
        >
          <LogOut className="h-5 w-5" />
          Sign Out
        </button>

        <CreatorVideoManageModal
          video={managingVideo}
          open={Boolean(managingVideo)}
          onClose={() => setManagingVideo(null)}
          onVideoUpdated={() => {
            setManagingVideo(null);
            void onRefreshVideos?.();
          }}
          onVideoDeleted={() => {
            setManagingVideo(null);
            void onRefreshVideos?.();
          }}
        />
      </div>
    </div>
  );
}
