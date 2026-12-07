import { useState } from 'react';
import { toast } from 'sonner';
import { APP_IDENTITY } from '@/config/appIdentity';
import { useFollow } from '@/hooks/useFollow';
import type { RequireAuth } from '@/lib/authIntent';
import { continueViewerAction } from '@/services/continueViewerAction';
import type { UserTier, Video } from '@/types';
import { ChannelHeader } from './channel/ChannelHeader';
import { ChannelProfileInfo } from './channel/ChannelProfileInfo';
import { ChannelVideoGrid } from './channel/ChannelVideoGrid';
import { useChannelData } from './channel/useChannelData';
import { SafetyReportDialog } from './safety/SafetyReportDialog';
import { TipCreatorModal } from './TipCreatorModal';

export interface CreatorPreview {
  id: string;
  display_name?: string | null;
  avatar_url?: string | null;
}

interface CreatorChannelScreenProps {
  creator: CreatorPreview;
  currentUserId: string | null;
  tier: UserTier;
  feedVideos?: Video[];
  onBack: () => void;
  onPlayVideo: (video: Video, playlist?: Video[]) => void;
  onRequireAuth: RequireAuth;
  onOpenOwnProfile?: () => void;
}

/** Full-page public channel screen for exploring a creator's profile, stats, and videos. */
export function CreatorChannelScreen({
  creator,
  currentUserId,
  tier,
  feedVideos = [],
  onBack,
  onPlayVideo,
  onRequireAuth,
  onOpenOwnProfile,
}: CreatorChannelScreenProps) {
  const [reportOpen, setReportOpen] = useState(false);
  const [tipOpen, setTipOpen] = useState(false);
  const isOwnChannel = Boolean(currentUserId && currentUserId === creator.id);
  const { following, busy: followBusy, toggleFollow, setFollowing } = useFollow(isOwnChannel ? null : creator.id, currentUserId ?? tier);

  const {
    profile,
    videos,
    loadingVideos,
    followerCount,
    setFollowerCount,
    followingCount,
  } = useChannelData({ creator, feedVideos });

  const displayName = profile?.display_name?.trim() || creator.display_name?.trim() || 'creator';
  const avatarUrl = profile?.avatar_url ?? creator.avatar_url ?? null;
  const totalLikes = videos.reduce((sum, v) => sum + (v.like_count || 0), 0);

  const handleFollowAction = async () => {
    if (tier === 'anonymous') {
      onRequireAuth({ reason: 'follow', resume: async () => {
        const { added } = await continueViewerAction('follow', creator.id);
        setFollowing(true);
        if (added) setFollowerCount((count) => count + 1);
        toast.success(`Following @${displayName}!`);
      } });
      return;
    }
    const wasFollowing = following;
    const { error } = await toggleFollow();
    if (!error) {
      setFollowerCount((count) => Math.max(0, count + (wasFollowing ? -1 : 1)));
      toast.success(wasFollowing ? `Unfollowed @${displayName}` : `Following @${displayName}!`);
    }
  };

  const handleShareChannel = async () => {
    const channelUrl = new URL(`/?channel=${encodeURIComponent(creator.id)}`, window.location.origin).toString();
    const shareData = {
      title: `@${displayName} on ${APP_IDENTITY.name}`,
      text: `Check out @${displayName}'s videos on ${APP_IDENTITY.name}`,
      url: channelUrl,
    };

    if (navigator.share) {
      try {
        await navigator.share(shareData);
        return;
      } catch {
        // User cancelled
      }
    }
    try {
      await navigator.clipboard.writeText(channelUrl);
      toast.success('Channel link copied');
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div
      className="h-full overflow-y-auto overscroll-y-contain bg-black pb-24 text-white"
      style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))' }}
    >
      <ChannelHeader
        displayName={displayName}
        onBack={onBack}
        onShare={() => void handleShareChannel()}
        onReport={isOwnChannel ? undefined : () => setReportOpen(true)}
      />

      <div className="mx-auto max-w-md px-4 pt-6">
        <ChannelProfileInfo
          displayName={displayName}
          avatarUrl={avatarUrl}
          bio={profile?.bio}
          externalUrl={profile?.external_url}
          tipsEnabled={Boolean(profile?.tips_enabled)}
          isVerified={Boolean(profile?.is_verified)}
          followingCount={followingCount}
          followerCount={followerCount}
          totalLikes={totalLikes}
          isOwnChannel={isOwnChannel}
          following={following}
          followBusy={followBusy}
          onFollowAction={() => void handleFollowAction()}
          onTipCreator={() => {
            if (tier === 'anonymous') {
              onRequireAuth({ reason: 'sign-in', resume: () => setTipOpen(true) });
            } else {
              setTipOpen(true);
            }
          }}
          onOpenOwnProfile={onOpenOwnProfile}
        />

        <ChannelVideoGrid
          videos={videos}
          loadingVideos={loadingVideos}
          onPlayVideo={(video) => onPlayVideo(video, videos)}
        />
      </div>

      <SafetyReportDialog
        open={reportOpen}
        target={{ type: 'profile', id: creator.id }}
        source="profile_menu"
        title={`@${displayName}`}
        onClose={() => setReportOpen(false)}
      />

      {!isOwnChannel && Boolean(profile?.tips_enabled) && (
        <TipCreatorModal
          open={tipOpen}
          creatorId={creator.id}
          creatorName={displayName}
          onClose={() => setTipOpen(false)}
        />
      )}
    </div>
  );
}
