import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { APP_IDENTITY } from '@/config/appIdentity';
import { useFollow } from '@/hooks/useFollow';
import { useLikes } from '@/hooks/useLikes';
import { useSoundState } from '@/hooks/useSoundState';
import { anonymousState } from '@/lib/anonymousState';
import { feedActions } from '@/lib/feedActions';
import { ageVerificationService } from '@/services/ageVerification';
import type { FeedSignalType } from '@/services/feedRanker';
import { supabase } from '@/services/supabase';
import type { AuthIntent } from '@/components/TrustConversionModal';
import type { UserTier, Video } from '@/types';
import type { RequireAuth } from '@/lib/authIntent';
import { continueViewerAction } from '@/services/continueViewerAction';

interface UseVideoCardActionsOptions {
  video: Video;
  isActive: boolean;
  tier: UserTier;
  onRequireAuth: RequireAuth;
  onFeedSignal?: (video: Video, signal: FeedSignalType) => void;
  shareUrl?: string;
}

/** Manages playback-adjacent interactions, age-restricted URL resolution, and feed action bindings for a VideoCard. */
export function useVideoCardActions({
  video,
  isActive,
  tier,
  onRequireAuth,
  onFeedSignal,
  shareUrl,
}: UseVideoCardActionsOptions) {
  const { liked, likeCount, toggleLike, setLiked, setLikeCount } = useLikes(video.id, video.like_count, tier);
  const { following, busy, toggleFollow, setFollowing } = useFollow(video.uploader_id, tier);
  const { isMuted, toggleMute } = useSoundState();

  const [showHeart, setShowHeart] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentCount, setCommentCount] = useState(video.comment_count);
  const [shareCount, setShareCount] = useState(video.share_count);
  const [saved, setSavedState] = useState(false);
  const saveVersion = useRef(0);
  const setSaved = useCallback((value: boolean) => {
    saveVersion.current += 1;
    setSavedState(value);
  }, []);
  const [savingVideo, setSavingVideo] = useState(false);
  const [captionExpanded, setCaptionExpanded] = useState(false);

  const lastTapRef = useRef(0);
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewedRef = useRef(false);

  const isRestricted = video.visibility === 'age_restricted';
  const [ageVerified, setAgeVerified] = useState(() => ageVerificationService.getSnapshot() === 'verified');
  const [ageModalOpen, setAgeModalOpen] = useState(false);
  const [conversionModalOpen, setConversionModalOpen] = useState(false);
  const [conversionIntent, setConversionIntent] = useState<AuthIntent>('default');
  const [playableUrls, setPlayableUrls] = useState({
    videoUrl: video.video_url,
    posterUrl: video.thumbnail_url,
  });

  useEffect(() => {
    return ageVerificationService.subscribe(() => {
      setAgeVerified(ageVerificationService.getSnapshot() === 'verified');
    });
  }, []);

  useEffect(() => {
    if (isRestricted && isActive && ageVerificationService.getSnapshot() === 'unknown') {
      void ageVerificationService.status().then((status) => {
        setAgeVerified(status === 'verified');
      });
    }
  }, [isRestricted, isActive]);

  useEffect(() => {
    setPlayableUrls({
      videoUrl: video.video_url,
      posterUrl: video.thumbnail_url,
    });

    if (isRestricted && ageVerified) {
      void fetch(`/api/media/restricted/${video.id}`, { credentials: 'same-origin' })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.video_url) {
            setPlayableUrls({
              videoUrl: data.video_url,
              posterUrl: data.thumbnail_url || video.thumbnail_url,
            });
          }
        })
        .catch(() => {});
    }
  }, [isRestricted, ageVerified, video.id, video.video_url, video.thumbnail_url]);

  useEffect(() => {
    setCommentCount(video.comment_count);
    setShareCount(video.share_count);
    setCaptionExpanded(false);
  }, [video.id, video.comment_count, video.share_count]);

  useEffect(() => {
    let active = true;
    const version = saveVersion.current;
    if (!isActive) return () => { active = false; };
    if (tier === 'anonymous') {
      setSaved(anonymousState.isSaved(video.id));
      const unsubscribe = anonymousState.subscribe(() => {
        if (active) setSaved(anonymousState.isSaved(video.id));
      });
      return () => {
        active = false;
        unsubscribe();
      };
    }
    setSavedState(false);
    void supabase.auth.getUser().then(async ({ data: { user } }) => {
      if (!user) return;
      const { data } = await supabase
        .from('saved_videos')
        .select('video_id')
        .eq('user_id', user.id)
        .eq('video_id', video.id)
        .maybeSingle();
      if (active && version === saveVersion.current) setSavedState(Boolean(data));
    }).catch(() => {});
    return () => { active = false; };
  }, [isActive, tier, video.id, setSaved]);

  useEffect(() => {
    if (tier !== 'anonymous' && isActive && !viewedRef.current) {
      viewedRef.current = true;
      supabase.rpc('increment_view_count', { video_id: video.id }).then(() => {});
    }
    if (!isActive) {
      viewedRef.current = false;
    }
  }, [isActive, tier, video.id]);

  useEffect(() => {
    return () => {
      if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
    };
  }, []);

  const requestSave = useCallback(() => {
    onRequireAuth({ reason: 'save', resume: async () => {
      await continueViewerAction('save', video.id);
      setSaved(true);
      onFeedSignal?.(video, 'save');
      toast.success('Saved for later');
    } });
  }, [onRequireAuth, video, onFeedSignal, setSaved]);

  const requestLike = useCallback(() => {
    onRequireAuth({ reason: 'like', resume: async () => {
      const { added } = await continueViewerAction('like', video.id);
      setLiked(true);
      if (added) setLikeCount((count) => count + 1);
      onFeedSignal?.(video, 'like');
      toast.success('Added to your liked videos');
    } });
  }, [onRequireAuth, video, onFeedSignal, setLiked, setLikeCount]);

  const handleSaveVideo = useCallback(async () => {
    if (tier === 'anonymous') {
      const res = anonymousState.toggleSaved(video.id);
      if (res.limitReached) {
        setConversionIntent('save-limit');
        setConversionModalOpen(true);
        return;
      }
      setSaved(res.saved);
      if (res.saved) onFeedSignal?.(video, 'save');
      toast(res.saved ? 'Saved for 24h on this device' : 'Removed from Saved');
      return;
    }
    if (savingVideo) return;
    setSavingVideo(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        requestSave();
        return;
      }
      if (saved) {
        const { error } = await supabase
          .from('saved_videos')
          .delete()
          .eq('user_id', user.id)
          .eq('video_id', video.id);
        if (error) throw error;
        setSaved(false);
        toast('Removed from Saved');
      } else {
        const { error } = await supabase
          .from('saved_videos')
          .insert({ user_id: user.id, video_id: video.id });
        if (error) throw error;
        setSaved(true);
        onFeedSignal?.(video, 'save');
        toast.success('Saved for later');
      }
    } catch {
      toast.error('Could not update Saved. Try again.');
    } finally {
      setSavingVideo(false);
    }
  }, [tier, requestSave, savingVideo, saved, video, onFeedSignal, setSaved]);

  const handleMuteClick = useCallback(() => {
    const nextMuted = toggleMute();
    toast(nextMuted ? 'Sound off' : 'Sound on');
  }, [toggleMute]);

  const handleDoubleTap = useCallback(() => {
    if (tier === 'anonymous') {
      requestLike();
      return;
    }
    if (!liked) {
      toggleLike();
      onFeedSignal?.(video, 'like');
      toast.success('Added to your liked videos');
    }
    setShowHeart(true);
    setTimeout(() => setShowHeart(false), 800);
  }, [liked, toggleLike, tier, requestLike, video, onFeedSignal]);

  const handleTap = useCallback(() => {
    const now = Date.now();
    if (now - lastTapRef.current < 300) {
      if (tapTimerRef.current) {
        clearTimeout(tapTimerRef.current);
        tapTimerRef.current = null;
      }
      handleDoubleTap();
      lastTapRef.current = 0;
    } else {
      lastTapRef.current = now;
      tapTimerRef.current = setTimeout(() => {
        feedActions.emit('play-pause');
        lastTapRef.current = 0;
        tapTimerRef.current = null;
      }, 300);
    }
  }, [handleDoubleTap]);

  const handleLikeClick = useCallback(() => {
    if (tier === 'anonymous') {
      requestLike();
      return;
    }
    const wasLiked = liked;
    toggleLike();
    if (wasLiked) {
      toast('Removed from liked videos');
    } else {
      onFeedSignal?.(video, 'like');
      toast.success('Added to your liked videos');
    }
  }, [tier, toggleLike, requestLike, liked, video, onFeedSignal]);

  const handleShare = useCallback(async () => {
    const videoShareUrl = shareUrl ?? new URL(`/watch/${video.id}`, window.location.origin).toString();
    const shareData = {
      title: video.title,
      text: APP_IDENTITY.share.buildVideoShareText(video.description),
      url: videoShareUrl,
    };

    let shared = false;
    if (navigator.share) {
      try {
        await navigator.share(shareData);
        shared = true;
      } catch {
        // User cancelled share
      }
    } else {
      try {
        await navigator.clipboard.writeText(shareData.url);
        shared = true;
      } catch {
        // Clipboard not available
      }
    }

    if (shared) {
      if (tier !== 'anonymous') {
        supabase.rpc('increment_share_count', { video_id: video.id }).then(() => {});
      }
      onFeedSignal?.(video, 'send');
      setShareCount((count) => count + 1);
      toast.success(typeof navigator.share === 'function' ? 'Shared!' : 'Link copied to clipboard');
    }
  }, [video, shareUrl, tier, onFeedSignal]);

  const handleCommentClick = useCallback(() => {
    setCommentsOpen(true);
  }, []);

  const handleFollowClick = useCallback(async () => {
    if (tier === 'anonymous') {
      onRequireAuth({ reason: 'follow', resume: async () => {
        if (!video.uploader_id) return;
        await continueViewerAction('follow', video.uploader_id);
        setFollowing(true);
        toast.success('Following creator!');
      } });
      return;
    }
    const { error } = await toggleFollow();
    if (!error) {
      toast.success(following ? 'Unfollowed creator' : 'Following creator!');
    }
  }, [tier, onRequireAuth, toggleFollow, following, video.uploader_id, setFollowing]);

  useEffect(() => {
    if (!isActive) return;
    return feedActions.on('like', () => handleLikeClick());
  }, [isActive, handleLikeClick]);

  useEffect(() => {
    if (!isActive) return;
    return feedActions.on('comments', () => handleCommentClick());
  }, [isActive, handleCommentClick]);

  useEffect(() => {
    if (!isActive) return;
    return feedActions.on('share', () => void handleShare());
  }, [isActive, handleShare]);

  return {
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
  };
}
