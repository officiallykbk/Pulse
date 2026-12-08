import { useState, useEffect, useCallback, useRef } from 'react';
import { VideoFeed } from '@/components/VideoFeed';
import { BottomNav } from '@/components/BottomNav';
import { ProfileScreen } from '@/components/ProfileScreen';
import { CreatorChannelScreen, type CreatorPreview } from '@/components/CreatorChannelScreen';
import { UploadScreen } from '@/components/UploadScreen';
import { SearchScreen } from '@/components/SearchScreen';
import { SettingsScreen } from '@/components/SettingsScreen';
import { SupportScreen } from '@/components/SupportScreen';
import { EditProfileScreen } from '@/components/EditProfileScreen';
import { AdminDashboard } from '@/components/AdminDashboard';
import { CreatorStudioScreen } from '@/components/CreatorStudioScreen';
import { NotificationsScreen } from '@/components/NotificationsScreen';
import { SoundScreen } from '@/components/SoundScreen';
import { TagScreen } from '@/components/TagScreen';
import { TermsScreen } from '@/components/TermsScreen';
import { PrivacyScreen } from '@/components/PrivacyScreen';
import { SafetyCenterScreen } from '@/components/SafetyCenterScreen';
import { MandatoryAgeGate } from '@/components/MandatoryAgeGate';
import { Upload as UploadIcon, LogIn } from 'lucide-react';
import { AuthScreen } from '@/components/AuthScreen';
import { ProUpgradeModal } from '@/components/ProUpgradeModal';
import { SideRail } from '@/components/SideRail';
import { useAuth } from '@/hooks/useAuth';
import { useVideos, type FeedMode } from '@/hooks/useVideos';
import { useUserVideos } from '@/hooks/useUserVideos';
import { useNavigation, backLabel, type MainView } from '@/hooks/useNavigation';
import { usePaymentReturn } from '@/hooks/usePaymentReturn';
import { dailyActivity } from '@/lib/dailyActivity';
import { trackGuestSessionStartOnce } from '@/lib/funnelTelemetry';
import { ageVerificationService } from '@/services/ageVerification';
import { flushFeedOutcome, getFeedSessionId } from '@/services/feedRanker';
import { getUnreadNotificationCount } from '@/services/notificationsService';
import { blockUser } from '@/services/userBlocksService';
import type { Video } from '@/types';
import { APP_IDENTITY } from '@/config/appIdentity';
import { toast } from 'sonner';
import { authReasons, type AuthRequest } from '@/lib/authIntent';

function App() {
  const { user, tier, loading, signIn, signUp, signOut } = useAuth();
  const {
    feedMode,
    setFeedMode,
    videos,
    initialLoading,
    loadingMore,
    hasMore,
    loadVideos,
    loadVideoById,
    injectVideo,
    removeVideo,
    removeVideosByCreator,
    recordFeedSignal,
  } = useVideos();
  const { uploaded, liked: likedVideos, loading: userVideosLoading, refresh: refreshUserVideos } = useUserVideos(user?.id ?? null);
  const { entries, current, parent, push, back, selectTab, rememberVideo, filterWatchPlaylist } = useNavigation();
  const view = current.view;
  const [authOpen, setAuthOpen] = useState(false);
  const [authRequest, setAuthRequest] = useState<AuthRequest & { visitKey: string }>();
  const [latestUpload, setLatestUpload] = useState<Video | null>(null);
  const currentKey = useRef(current.key);
  currentKey.current = current.key;
  const authReady = useRef(!loading);
  if (!loading) authReady.current = true;
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [profileRefreshKey, setProfileRefreshKey] = useState(0);
  const [unreadCount, setUnreadCount] = useState(0);
  const [uploadSound, setUploadSound] = useState<{ audioTrackId: string; audioTitle?: string | null } | null>(null);

  const handlePaymentReturnVerified = useCallback(() => {
    setUpgradeOpen(false);
    setProfileRefreshKey((k) => k + 1);
  }, []);
  usePaymentReturn(!loading, handlePaymentReturnVerified);
  const [adLocked, setAdLocked] = useState(false);
  const [feedReady, setFeedReady] = useState(false);
  const [resolvedVideoId, setResolvedVideoId] = useState<string | null>(null);
  const selectedVideoId = current.videoId;

  useEffect(() => {
    if (view === 'home' || view === 'watch') {
      dailyActivity.markActive();
      if (tier === 'anonymous') {
        trackGuestSessionStartOnce();
      }
    }
  }, [view, tier]);

  useEffect(() => {
    void loadVideos(true).finally(() => setFeedReady(true));
  }, [loadVideos]);

  useEffect(() => {
    if (!feedReady || !selectedVideoId || (current.view === 'watch' && current.playlist?.length)) return;
    let active = true;
    void loadVideoById(selectedVideoId).finally(() => {
      if (active) setResolvedVideoId(selectedVideoId);
    });
    return () => { active = false; };
  }, [feedReady, selectedVideoId, current, loadVideoById]);

  useEffect(() => { setAdLocked(false); }, [current.key]);
  useEffect(() => {
    if (latestUpload && (latestUpload.uploader_id !== user?.id || uploaded.some((video) => video.id === latestUpload.id))) setLatestUpload(null);
  }, [uploaded, latestUpload, user?.id]);
  useEffect(() => { setAuthOpen(false); setAuthRequest(undefined); }, [current.key]);
  useEffect(() => {
    if (view === 'profile' && user) void refreshUserVideos();
  }, [view, user, refreshUserVideos]);
  useEffect(() => {
    if (!user && feedMode === 'following') {
      setFeedMode('for_you');
    }
  }, [user, feedMode, setFeedMode]);

  useEffect(() => {
    if (!user) {
      setUnreadCount(0);
      return;
    }
    let active = true;
    void getUnreadNotificationCount().then((count) => {
      if (active) setUnreadCount(count);
    });
    return () => { active = false; };
  }, [user, view]);

  const requireAuth = useCallback((request: AuthRequest = { reason: 'sign-in' }) => {
    setAuthRequest({ ...request, visitKey: currentKey.current });
    setAuthOpen(true);
  }, []);

  const handleLoadMore = useCallback(() => {
    loadVideos(false);
  }, [loadVideos]);

  const handleUpgradeClick = useCallback(() => {
    if (tier === 'anonymous') {
      requireAuth({ reason: 'upgrade', resume: () => setUpgradeOpen(true) });
    } else {
      setUpgradeOpen(true);
    }
  }, [tier, requireAuth]);

  const handleUploadSuccess = useCallback((video: Video) => {
    const hydratedVideo: Video = {
      ...video,
      uploader:
        video.uploader ??
        (user
          ? {
              id: user.id,
              display_name: user.email?.split('@')[0] ?? null,
              avatar_url: null,
            }
          : null),
    };
    const isScheduledFuture = Boolean(
      hydratedVideo.publish_at && new Date(hydratedVideo.publish_at).getTime() > Date.now()
    );
    if (hydratedVideo.is_active && hydratedVideo.status === 'published' && !isScheduledFuture) {
      injectVideo(hydratedVideo);
    }
    setLatestUpload(hydratedVideo);
    setUploadSound(null);
    setProfileRefreshKey((key) => key + 1);
    selectTab('profile');
    toast.success(
      hydratedVideo.visibility === 'private'
        ? (hydratedVideo.media_type === 'carousel' ? 'Private photos saved to My Videos.' : 'Private video saved to My Videos.')
        : isScheduledFuture
        ? 'Scheduled! Your post will go live automatically.'
        : 'Video published! Your reel is live now.'
    );
  }, [injectVideo, selectTab, user]);

  const handleSignOut = useCallback(async () => {
    await signOut();
    toast('Signed out of Pulse');
  }, [signOut]);

  const handlePlayVideo = useCallback((video: Video, playlist: Video[] = [video]) => {
    push({ view: 'watch', videoId: video.id, playlist });
  }, [push]);

  const handleOpenChannel = useCallback((creator: CreatorPreview) => {
    if (parent?.view === 'channel' && parent.creator.id === creator.id) back();
    else push({ view: 'channel', creator });
  }, [parent, back, push]);

  const handleOpenTag = useCallback((tag: string) => {
    const clean = tag.replace(/^#/, '').trim().toLowerCase();
    if (!clean) return;
    if (parent?.view === 'tag' && parent.tag === clean) back();
    else push({ view: 'tag', tag: clean });
  }, [parent, back, push]);

  const handleFeedModeChange = useCallback((nextMode: FeedMode) => {
    if (nextMode === 'following' && !user) {
      requireAuth({
        reason: 'sign-in',
        resume: () => setFeedMode('following'),
      });
      return;
    }
    setFeedMode(nextMode);
  }, [user, requireAuth, setFeedMode]);

  const handleNotInterested = useCallback((video: Video) => {
    if (video.served_id) {
      flushFeedOutcome({
        servedId: video.served_id,
        sessionId: getFeedSessionId(Boolean(user)),
        outcome: 'skip',
        firstFrameMs: null,
        watchedMs: 0,
        didComplete: false,
        didSkip: true,
        didLike: false,
        didSave: false,
        didSend: false,
      });
    }
    removeVideo(video.id);
    toast('We’ll show fewer reels like this');
  }, [user, removeVideo]);

  const handleBlockCreator = useCallback((video: Video) => {
    const targetId = video.uploader_id;
    if (!targetId) return;
    const creatorLabel = video.uploader?.display_name?.trim() || 'creator';

    const executeBlock = async () => {
      try {
        await blockUser(targetId);
        removeVideosByCreator(targetId);
        if (current.view === 'watch') {
          filterWatchPlaylist((v) => v.uploader_id !== targetId);
        }
        toast.success(`Blocked @${creatorLabel}`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Could not block creator');
      }
    };

    if (!user) {
      requireAuth({
        reason: 'sign-in',
        resume: executeBlock,
      });
      return;
    }
    void executeBlock();
  }, [user, requireAuth, removeVideosByCreator, current.view, filterWatchPlaylist]);

  const handleSelectTab = (tab: MainView) => {
    if (!adLocked) selectTab(tab);
  };

  if ((loading && !authReady.current) || initialLoading) {
    return (
      <div role="status" aria-label="Loading Pulse" className="flex min-h-screen flex-col items-center justify-center gap-3 bg-black">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent shadow-[0_0_30px_rgba(0,230,118,0.18)] animate-pulse-mark">
          <span className="text-2xl font-black text-white">{APP_IDENTITY.logo.symbol}</span>
        </div>
        <span className="text-[11px] font-semibold tracking-[0.2em] text-white/45">{APP_IDENTITY.logo.text.toUpperCase()}</span>
      </div>
    );
  }

  return (
    <div className="device-shell fixed inset-0 bg-black text-white">
      <SideRail
        activeView={current.mainView}
        onChange={handleSelectTab}
        disabled={adLocked}
        unreadCount={unreadCount}
      />

      <div className="device-column relative flex-1 bg-black">
        {/* Keep list screens mounted while exploring their children, preserving query, tab and scroll.
            Only the active video viewer is mounted, so hidden screens cannot keep players alive. */}
        {entries.map((visit) => (
          <div key={visit.key} hidden={visit.key !== current.key} className="h-full">
            {visit.key === current.key && (visit.view === 'home' || visit.view === 'watch') && (
              <VideoFeed
                videos={visit.view === 'watch' ? visit.playlist ?? videos.filter((video) => video.id === visit.videoId) : videos}
                tier={tier}
                currentUserId={user?.id ?? null}
                hasMore={visit.view === 'home' && hasMore}
                loadingMore={visit.view === 'home' && loadingMore}
                loadingVideo={visit.view === 'watch' && resolvedVideoId !== visit.videoId}
                onLoadMore={handleLoadMore}
                onUpgrade={handleUpgradeClick}
                onRequireAuth={requireAuth}
                onSearch={() => push({ view: 'search' })}
                onBack={visit.view === 'watch' ? back : undefined}
                backLabel={backLabel(parent)}
                onOpenChannel={handleOpenChannel}
                onOpenSound={(audioTrackId, audioTitle) => push({ view: 'sound', audioTrackId, audioTitle })}
                onOpenTag={handleOpenTag}
                onNotInterested={visit.view === 'home' ? handleNotInterested : undefined}
                onBlockCreator={handleBlockCreator}
                feedMode={visit.view === 'home' ? feedMode : undefined}
                onFeedModeChange={visit.view === 'home' ? handleFeedModeChange : undefined}
                onAdLockChange={setAdLocked}
                onFeedSignal={visit.view === 'home' ? recordFeedSignal : (video, signal) => recordFeedSignal(video, signal)}
                initialVideoId={visit.view === 'home' && resolvedVideoId === visit.videoId && !videos.some((video) => video.id === visit.videoId) ? undefined : visit.videoId}
                onActiveVideoChange={rememberVideo}
                shareOrigin={import.meta.env.VITE_PUBLIC_APP_URL || window.location.origin}
              />
            )}

            {visit.view === 'channel' && (
              <CreatorChannelScreen
                creator={visit.creator}
                currentUserId={user?.id ?? null}
                tier={tier}
                feedVideos={videos}
                onBack={back}
                onPlayVideo={handlePlayVideo}
                onRequireAuth={requireAuth}
                onOpenOwnProfile={() => selectTab('profile')}
              />
            )}

            {visit.view === 'search' && (
              <SearchScreen
                onBack={back}
                onPlayVideo={handlePlayVideo}
                onOpenChannel={handleOpenChannel}
                onOpenTag={handleOpenTag}
              />
            )}

            {visit.view === 'upload' && user && (
              <UploadScreen
                onUploaded={handleUploadSuccess}
                initialSound={uploadSound}
                onClearSound={() => setUploadSound(null)}
              />
            )}

            {visit.view === 'upload' && !user && (
              <div className="flex h-full overflow-y-auto overscroll-y-contain flex-col items-center justify-center bg-black px-6 pb-24">
                <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-surface-raised">
                  <UploadIcon className="h-8 w-8 text-white/40" />
                </div>
                <h2 className="mb-2 text-lg font-semibold text-white">Sign in to upload</h2>
                <p className="mb-6 text-center text-sm text-white/50">
                  Create an account or sign in to share your videos with Ghana
                </p>
                <button
                  onClick={() => requireAuth({ reason: 'upload' })}
                  className="flex items-center gap-2 rounded-full bg-accent px-6 py-3 font-semibold text-white transition-colors active:bg-accent-hover"
                >
                  <LogIn className="h-5 w-5" />
                  Sign In
                </button>
              </div>
            )}

            {visit.view === 'profile' && (
              <ProfileScreen
                key={user?.id ?? 'guest'}
                active={visit.key === current.key}
                email={user?.email ?? null}
                tier={tier}
                uploadedVideos={latestUpload && latestUpload.uploader_id === user?.id && !uploaded.some((video) => video.id === latestUpload.id) ? [latestUpload, ...uploaded] : uploaded}
                uploadedVideoId={latestUpload?.uploader_id === user?.id ? latestUpload?.id : undefined}
                onRefreshVideos={refreshUserVideos}
                likedVideos={likedVideos}
                loadingVideos={userVideosLoading}
                onUpgrade={handleUpgradeClick}
                onSignIn={() => requireAuth()}
                onSignOut={handleSignOut}
                onOpenSettings={() => push({ view: 'settings' })}
                onOpenEditProfile={() => push({ view: 'editProfile' })}
                onOpenStudio={() => push({ view: 'studio' })}
                refreshKey={profileRefreshKey}
                onPlayVideo={handlePlayVideo}
                onOpenChannel={handleOpenChannel}
              />
            )}

            {visit.view === 'inbox' && (
              <NotificationsScreen
                signedIn={Boolean(user)}
                onSignIn={() => requireAuth({ reason: 'sign-in' })}
                onOpenVideo={(videoId) => push({ view: 'watch', videoId })}
                onOpenChannel={handleOpenChannel}
                onUnreadCountChange={setUnreadCount}
              />
            )}

            {visit.view === 'studio' && (
              <CreatorStudioScreen
                signedIn={Boolean(user)}
                onSignIn={() => requireAuth({ reason: 'sign-in' })}
                onBack={back}
              />
            )}

            {visit.view === 'sound' && (
              <SoundScreen
                audioTrackId={visit.audioTrackId}
                audioTitle={visit.audioTitle}
                onBack={back}
                onPlayVideo={handlePlayVideo}
                onUseSound={(sound) => {
                  setUploadSound(sound);
                  selectTab('upload');
                }}
              />
            )}

            {visit.view === 'tag' && (
              <TagScreen
                tag={visit.tag}
                onBack={back}
                onPlayVideo={handlePlayVideo}
              />
            )}

            {visit.view === 'settings' && (
              <SettingsScreen
                tier={tier}
                onBack={back}
                onRequireAuth={() => requireAuth({ reason: 'settings' })}
                onSignOut={handleSignOut}
                onOpenAdmin={() => push({ view: 'admin' })}
                onOpenTerms={() => push({ view: 'terms' })}
                onOpenPrivacy={() => push({ view: 'privacy' })}
                onOpenSafety={() => push({ view: 'safety' })}
                onOpenSupport={() => push({ view: 'support' })}
                onDeleted={() => {
                  setProfileRefreshKey((k) => k + 1);
                  selectTab('home');
                }}
              />
            )}

            {visit.view === 'terms' && <TermsScreen onBack={back} />}
            {visit.view === 'privacy' && <PrivacyScreen onBack={back} />}
            {visit.view === 'safety' && <SafetyCenterScreen onBack={back} />}

            {visit.view === 'admin' && <AdminDashboard onBack={back} />}

            {visit.view === 'support' && <SupportScreen onBack={back} />}

            {visit.view === 'editProfile' && (
              <EditProfileScreen
                onBack={back}
                onSaved={(savedName) => {
                  setProfileRefreshKey((k) => k + 1);
                  back();
                  toast.success(savedName ? `You're in, ${savedName}.` : 'Profile updated. Smooth.');
                }}
              />
            )}
          </div>
        ))}

      <BottomNav
        activeView={current.mainView}
        disabled={adLocked}
        unreadCount={unreadCount}
        onChange={handleSelectTab}
      />
      </div>

      <AuthScreen
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        reason={authRequest ? authReasons[authRequest.reason] : undefined}
        onAuthenticated={() => {
          if (authRequest?.visitKey === currentKey.current) {
            void Promise.resolve().then(() => authRequest.resume?.()).catch(() => {
              toast.error('Signed in, but the action could not finish. Please try again.');
            });
          }
          setAuthRequest(undefined);
        }}
        onSignIn={signIn}
        onSignUp={signUp}
      />

      <ProUpgradeModal
        open={upgradeOpen}
        email={user?.email ?? ''}
        tier={tier}
        onClose={() => setUpgradeOpen(false)}
        onSuccess={() => {
          setUpgradeOpen(false);
          window.location.reload();
        }}
      />

      <MandatoryAgeGate
        onConfirmed={() => {
          if (ageVerificationService.getSnapshot() === 'verified') {
            void loadVideos(true);
            return;
          }
          const unsubscribe = ageVerificationService.subscribe(() => {
            if (ageVerificationService.getSnapshot() === 'verified') {
              unsubscribe();
              void loadVideos(true);
            }
          });
        }}
      />
    </div>
  );
}

export default App;
