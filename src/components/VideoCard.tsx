import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Heart, Volume2, VolumeX } from 'lucide-react';
import { isPhotoCarouselsEnabled, isPlaybackGesturesEnabled } from '@/config/features';
import { AgeGateModal } from '@/components/AgeGateModal';
import { CommentsSheet } from '@/components/CommentsSheet';
import { CarouselPlayer } from '@/components/player/CarouselPlayer';
import { TipCreatorModal } from '@/components/TipCreatorModal';
import type { RequireAuth } from '@/lib/authIntent';
import type { CreatorPreview } from '@/components/CreatorChannelScreen';
import { TrustConversionModal } from '@/components/TrustConversionModal';
import { VideoOptionsSheet } from '@/components/VideoOptionsSheet';
import { VideoPlayer, type PlayerSlotState } from '@/components/VideoPlayer';
import type { FeedSignalType } from '@/services/feedRanker';
import { sessionService } from '@/services/session';
import type { UserTier, Video } from '@/types';
import { AgeGateOverlay } from './video-card/AgeGateOverlay';
import { VideoActionRail } from './video-card/VideoActionRail';
import { VideoCaption } from './video-card/VideoCaption';
import { useVideoCardActions } from './video-card/useVideoCardActions';

interface VideoCardProps {
  video: Video;
  isActive: boolean;
  slotState?: PlayerSlotState;
  tier: UserTier;
  currentUserId?: string | null;
  onRequireAuth: RequireAuth;
  onOpenChannel?: (creator: CreatorPreview) => void;
  onOpenSound?: (audioTrackId: string, audioTitle: string) => void;
  onOpenTag?: (tag: string) => void;
  onNotInterested?: (video: Video) => void;
  onBlockCreator?: (video: Video) => void;
  onFeedSignal?: (video: Video, signal: FeedSignalType) => void;
  shareUrl?: string;
}

/** Full-bleed feed video card with playback, gestures, action rail, and modal sheets. */
export const VideoCard = memo(function VideoCard({
  video,
  isActive,
  slotState,
  tier,
  currentUserId,
  onRequireAuth,
  onOpenChannel,
  onOpenSound,
  onOpenTag,
  onNotInterested,
  onBlockCreator,
  onFeedSignal,
  shareUrl,
}: VideoCardProps) {
  const [tipOpen, setTipOpen] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const holdTimerRef = useRef<number | null>(null);
  const holdStartRef = useRef<{ x: number; y: number } | null>(null);
  const holdActivatedRef = useRef(false);
  const [currentPinnedCommentId, setCurrentPinnedCommentId] = useState<string | null>(
    video.pinned_comment_id ?? null
  );
  useEffect(() => {
    setCurrentPinnedCommentId(video.pinned_comment_id ?? null);
  }, [video.id, video.pinned_comment_id]);

  // Always reset 2x speed when slot leaves active
  useEffect(() => {
    if (!isActive || (slotState && slotState !== 'active')) {
      if (holdTimerRef.current) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      holdStartRef.current = null;
      holdActivatedRef.current = false;
      setPlaybackRate(1);
    }
  }, [isActive, slotState]);

  const cancelSpeedHold = useCallback(() => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdStartRef.current = null;
    setPlaybackRate(1);
  }, []);

  useEffect(() => () => cancelSpeedHold(), [cancelSpeedHold]);

  const handleSurfacePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!isPlaybackGesturesEnabled() || !isActive) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relX = (e.clientX - rect.left) / rect.width;
    if (relX > 0.2 && relX < 0.8) return;

    holdActivatedRef.current = false;
    holdStartRef.current = { x: e.clientX, y: e.clientY };
    holdTimerRef.current = window.setTimeout(() => {
      holdActivatedRef.current = true;
      setPlaybackRate(2);
    }, 350);
  }, [isActive]);

  const handleSurfacePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!holdStartRef.current) return;
    const dy = Math.abs(e.clientY - holdStartRef.current.y);
    if (dy > 10) {
      cancelSpeedHold();
    }
  }, [cancelSpeedHold]);

  const activeUserId = currentUserId !== undefined ? currentUserId : (sessionService.getSnapshot().user?.id ?? null);
  const canTipCreator = Boolean(
    video.uploader_id &&
    video.uploader_id !== activeUserId &&
    video.uploader?.tips_enabled === true
  );
  const {
    liked,
    likeCount,
    following,
    busy,
    isMuted,
    showHeart,
    optionsOpen,
    setOptionsOpen,
    commentsOpen,
    setCommentsOpen,
    commentCount,
    setCommentCount,
    shareCount,
    saved,
    savingVideo,
    captionExpanded,
    setCaptionExpanded,
    isRestricted,
    ageVerified,
    setAgeVerified,
    ageModalOpen,
    setAgeModalOpen,
    conversionModalOpen,
    setConversionModalOpen,
    conversionIntent,
    playableUrls,
    handleSaveVideo,
    requestSave,
    handleMuteClick,
    handleTap,
    handleLikeClick,
    handleShare,
    handleCommentClick,
    handleFollowClick,
  } = useVideoCardActions({
    video,
    isActive,
    tier,
    onRequireAuth,
    onFeedSignal,
    shareUrl,
  });

  const creatorName = video.uploader?.display_name || 'creator';
  const isCarousel = Boolean(
    isPhotoCarouselsEnabled() &&
    video.media_type === 'carousel' &&
    Array.isArray(video.carousel_images) &&
    video.carousel_images.length > 0
  );
  const handleSurfaceClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (holdActivatedRef.current) {
      holdActivatedRef.current = false;
      e.stopPropagation();
      return;
    }
    handleTap();
  }, [handleTap]);
  const handleOpenChannel = useCallback(() => {
    if (!onOpenChannel) return;
    onOpenChannel({
      id: video.uploader_id || video.uploader?.id || `creator-${creatorName}`,
      display_name: video.uploader?.display_name || creatorName,
      avatar_url: video.uploader?.avatar_url ?? null,
    });
  }, [onOpenChannel, video.uploader_id, video.uploader, creatorName]);

  return (
    <div className="absolute inset-0">
      {isCarousel && video.carousel_images ? (
        <CarouselPlayer
          slides={video.carousel_images}
          audioUrl={video.video_url}
          isActive={isActive && (!isRestricted || ageVerified)}
          slotState={slotState}
          onTap={handleTap}
        />
      ) : (
        <VideoPlayer
          videoId={video.id}
          videoUrl={playableUrls.videoUrl}
          posterUrl={playableUrls.posterUrl}
          captionsUrl={video.captions_url}
          playbackRate={playbackRate}
          isActive={isActive && (!isRestricted || ageVerified)}
          slotState={slotState}
        />
      )}

      {isRestricted && !ageVerified && (
        <AgeGateOverlay onConfirmAge={() => setAgeModalOpen(true)} />
      )}

      {!isCarousel && (
        <div
          className="absolute inset-0 z-10"
          onClick={handleSurfaceClick}
          onPointerDown={handleSurfacePointerDown}
          onPointerMove={handleSurfacePointerMove}
          onPointerUp={cancelSpeedHold}
          onPointerCancel={cancelSpeedHold}
          onPointerLeave={cancelSpeedHold}
          data-testid="video-tap-surface"
        />
      )}

      <div className="pointer-events-none absolute inset-0 z-[15] bg-gradient-to-t from-black/70 via-transparent to-black/20" />

      {showHeart && (
        <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
          <Heart
            className="h-24 w-24 fill-accent text-accent"
            style={{ animation: 'heartPop 0.8s ease-out' }}
          />
        </div>
      )}

      <VideoCaption
        creatorName={creatorName}
        isVerified={Boolean(video.uploader?.is_verified)}
        title={video.title}
        description={video.description}
        audioTrackId={video.audio_track_id}
        audioTitle={video.audio_title}
        expanded={captionExpanded}
        onToggleExpand={() => setCaptionExpanded((expanded) => !expanded)}
        onOpenChannel={handleOpenChannel}
        onOpenSound={onOpenSound}
        onOpenTag={onOpenTag}
      />

      <VideoActionRail
        creatorName={creatorName}
        uploaderId={video.uploader_id}
        uploaderDisplayName={video.uploader?.display_name}
        uploaderAvatarUrl={video.uploader?.avatar_url}
        following={following}
        followBusy={busy}
        liked={liked}
        likeCount={likeCount}
        commentCount={commentCount}
        saved={saved}
        savingVideo={savingVideo}
        shareCount={shareCount}
        onOpenChannel={handleOpenChannel}
        onFollowClick={() => void handleFollowClick()}
        onLikeClick={handleLikeClick}
        onCommentClick={handleCommentClick}
        onSaveClick={() => void handleSaveVideo()}
        onTipClick={canTipCreator ? () => {
          if (tier === 'anonymous') {
            onRequireAuth({ reason: 'sign-in', resume: () => setTipOpen(true) });
          } else {
            setTipOpen(true);
          }
        } : undefined}
        onOptionsClick={() => setOptionsOpen(true)}
      />

      <div className="video-mute absolute right-3.5 z-50">
        <button
          onClick={handleMuteClick}
          data-testid="mute-toggle-btn"
          aria-label={isMuted ? 'Unmute sound' : 'Mute sound'}
          className={`flex h-10 w-10 items-center justify-center rounded-full border shadow-lg backdrop-blur-md transition-all active:scale-90 ${
            isMuted
              ? 'border-white/15 bg-black/45 text-white hover:bg-black/65'
              : 'border-white bg-white text-black'
          }`}
        >
          {isMuted ? <VolumeX className="h-[18px] w-[18px]" /> : <Volume2 className="h-[18px] w-[18px]" />}
          <span className="sr-only">{isMuted ? 'Muted' : 'Sound'}</span>
        </button>
      </div>

      <VideoOptionsSheet
        video={video}
        open={optionsOpen}
        onClose={() => setOptionsOpen(false)}
        saved={saved}
        saving={savingVideo}
        shareCount={shareCount}
        shareUrl={shareUrl ?? new URL(`/watch/${video.id}`, window.location.origin).toString()}
        onSave={() => void handleSaveVideo()}
        onShare={handleShare}
        onNotInterested={onNotInterested ? () => onNotInterested(video) : undefined}
        onBlockCreator={onBlockCreator ? () => onBlockCreator(video) : undefined}
      />

      <CommentsSheet
        videoId={video.id}
        videoOwnerId={video.uploader_id}
        commentsEnabled={video.comments_enabled !== false}
        pinnedCommentId={currentPinnedCommentId}
        onPinnedCommentChange={setCurrentPinnedCommentId}
        open={commentsOpen}
        onClose={() => setCommentsOpen(false)}
        onRequireAuth={onRequireAuth}
        onCommentCountChange={(delta) => setCommentCount((count) => Math.max(0, count + delta))}
        onOpenChannel={(creator) => {
          setCommentsOpen(false);
          onOpenChannel?.(creator);
        }}
      />

      {canTipCreator && video.uploader_id && (
        <TipCreatorModal
          open={tipOpen}
          creatorId={video.uploader_id}
          creatorName={creatorName}
          videoId={video.id}
          onClose={() => setTipOpen(false)}
        />
      )}

      <AgeGateModal
        open={ageModalOpen}
        onClose={() => setAgeModalOpen(false)}
        onVerified={() => setAgeVerified(true)}
        contentTitle={video.title}
      />

      <TrustConversionModal
        open={conversionModalOpen}
        intent={conversionIntent}
        onClose={() => setConversionModalOpen(false)}
        onContinueToAuth={requestSave}
      />
    </div>
  );
});
