import { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  BarChart3,
  CalendarClock,
  Captions,
  Eye,
  EyeOff,
  Film,
  Loader2,
  MessageCircle,
  MessageCircleOff,
  Pencil,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useModalNavigation } from '@/hooks/useModalNavigation';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import { validateAndUploadCaptionsFile } from '@/services/carouselUpload';
import {
  getCreatorVideoInsights,
  type CreatorVideoInsights,
} from '@/services/creatorStudioService';
import {
  publishScheduledVideoNow,
  setVideoCaptionsUrl,
  setVideoCommentsEnabled,
  setVideoVisibility,
  updateVideoDetails,
  deleteVideoAsCreator,
} from '@/services/creatorVideoService';
import type { Video, VideoVisibility } from '@/types';

interface CreatorVideoManageModalProps {
  video: Video | null;
  open: boolean;
  onClose: () => void;
  onVideoUpdated?: (updated: Video) => void;
  onVideoDeleted?: (videoId: string) => void;
}

type ViewMode = 'menu' | 'insights' | 'edit' | 'confirm_delete';

/** Bottom sheet modal allowing creators to hide, edit, or delete their uploaded videos. */
export function CreatorVideoManageModal({
  video,
  open,
  onClose,
  onVideoUpdated,
  onVideoDeleted,
}: CreatorVideoManageModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const close = useModalNavigation(open && Boolean(video), onClose, dialogRef);

  const [mode, setMode] = useState<ViewMode>('menu');
  const [loading, setLoading] = useState(false);
  const [insights, setInsights] = useState<CreatorVideoInsights | null>(null);
  const [loadingInsights, setLoadingInsights] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [captionsUploading, setCaptionsUploading] = useState(false);
  const captionsInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (video) {
      setEditTitle(video.title);
      setEditDescription(video.description || '');
      setInsights(null);
      setMode('menu');
    }
  }, [video]);

  if (!open || !video || typeof document === 'undefined') return null;

  const isScheduledFuture = Boolean(
    video.publish_at && new Date(video.publish_at).getTime() > Date.now()
  );
  const isCurrentlyPrivate = video.visibility === 'private' || (!video.is_active && !isScheduledFuture);
  const currentVisibility: VideoVisibility = isCurrentlyPrivate
    ? 'private'
    : video.visibility === 'age_restricted'
    ? 'age_restricted'
    : 'public';

  const handleSelectVisibility = async (nextVisibility: VideoVisibility) => {
    if (nextVisibility === currentVisibility) return;
    setLoading(true);
    try {
      await setVideoVisibility(video.id, nextVisibility);
      const updated: Video = {
        ...video,
        visibility: nextVisibility,
        is_active: nextVisibility !== 'private',
      };
      onVideoUpdated?.(updated);
      toast.success(
        nextVisibility === 'private'
          ? 'Video hidden from public view'
          : nextVisibility === 'age_restricted'
          ? 'Video set to 18+ restricted'
          : 'Video is now public'
      );
      void close();
    } catch (err) {
      toast.error((err as Error).message || 'Failed to update visibility');
    } finally {
      setLoading(false);
    }
  };

  const handleToggleVisibility = () => {
    const nextVisibility: VideoVisibility = isCurrentlyPrivate ? 'public' : 'private';
    void handleSelectVisibility(nextVisibility);
  };

  const commentsEnabled = video.comments_enabled !== false;

  const handlePublishScheduledNow = async () => {
    setLoading(true);
    try {
      await publishScheduledVideoNow(video.id, currentVisibility);
      onVideoUpdated?.({
        ...video,
        publish_at: null,
        is_active: currentVisibility !== 'private',
      });
      toast.success('Published live!');
      void close();
    } catch (err) {
      toast.error((err as Error).message || 'Could not publish scheduled post');
    } finally {
      setLoading(false);
    }
  };

  const handleAttachCaptions = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCaptionsUploading(true);
    try {
      const uploadedUrl = await validateAndUploadCaptionsFile(file);
      await setVideoCaptionsUrl(video.id, uploadedUrl);
      onVideoUpdated?.({ ...video, captions_url: uploadedUrl });
      toast.success('WebVTT captions attached');
    } catch (err) {
      toast.error((err as Error).message || 'Could not upload captions');
    } finally {
      setCaptionsUploading(false);
      if (captionsInputRef.current) captionsInputRef.current.value = '';
    }
  };

  const handleRemoveCaptions = async () => {
    setCaptionsUploading(true);
    try {
      await setVideoCaptionsUrl(video.id, null);
      onVideoUpdated?.({ ...video, captions_url: null });
      toast('Captions removed');
    } catch (err) {
      toast.error((err as Error).message || 'Could not remove captions');
    } finally {
      setCaptionsUploading(false);
    }
  };

  const handleToggleComments = async () => {
    setLoading(true);
    try {
      const next = !commentsEnabled;
      await setVideoCommentsEnabled(video.id, next);
      onVideoUpdated?.({ ...video, comments_enabled: next });
      toast.success(next ? 'Comments turned on' : 'Comments turned off');
    } catch (err) {
      toast.error((err as Error).message || 'Failed to update comment settings');
    } finally {
      setLoading(false);
    }
  };

  const handleOpenInsights = async () => {
    setMode('insights');
    if (insights) return;
    setLoadingInsights(true);
    try {
      const data = await getCreatorVideoInsights(video.id);
      setInsights(data);
    } catch {
      setInsights({
        video_id: video.id,
        impressions: video.view_count,
        views: video.view_count,
        completes: 0,
        skips: 0,
        completion_rate: 0,
        likes: video.like_count,
        saves: 0,
        shares: video.share_count,
        comments: video.comment_count,
        median_first_frame_ms: null,
        small_creator_boost_active: video.view_count < 20,
        hidden_audience_eligible: video.view_count < 50,
      });
    } finally {
      setLoadingInsights(false);
    }
  };

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTitle.trim()) {
      toast.error('Title cannot be empty');
      return;
    }

    setLoading(true);
    try {
      const res = await updateVideoDetails(video.id, {
        title: editTitle,
        description: editDescription,
      });
      const updated: Video = {
        ...video,
        title: res.title,
        description: res.description,
        tags: res.tags,
      };
      onVideoUpdated?.(updated);
      toast.success('Video details updated');
      void close();
    } catch (err) {
      toast.error((err as Error).message || 'Failed to update details');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmDelete = async () => {
    setLoading(true);
    try {
      await deleteVideoAsCreator(video);
      onVideoDeleted?.(video.id);
      toast.success('Video deleted permanently');
      void close();
    } catch (err) {
      toast.error((err as Error).message || 'Failed to delete video');
    } finally {
      setLoading(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[110] flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center p-0 sm:p-4"
      role="presentation"
    >
      <button
        type="button"
        aria-label="Close modal background"
        onClick={() => !loading && close()}
        className="absolute inset-0 h-full w-full cursor-default"
      />

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="manage-video-title"
        className="relative z-10 w-full max-w-md rounded-t-2xl sm:rounded-2xl border border-white/10 bg-surface-raised p-5 text-white shadow-2xl animate-fade-in"
        style={{
          maxHeight: '90dvh',
          paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom, 0px))',
        }}
      >
        {/* Header */}
        <div className="mb-4 flex items-center justify-between">
          <h2 id="manage-video-title" className="text-base font-bold text-white">
            {mode === 'menu' && 'Manage Video'}
            {mode === 'insights' && 'Video Insights'}
            {mode === 'edit' && 'Edit Video Details'}
            {mode === 'confirm_delete' && 'Delete Video'}
          </h2>
          <button
            type="button"
            onClick={() => !loading && close()}
            disabled={loading}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/60 transition-colors hover:text-white disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Video Card Summary */}
        <div className="mb-4 flex items-center gap-3 rounded-xl bg-surface-elevated p-2.5">
          <div className="h-12 w-20 flex-shrink-0 overflow-hidden rounded-md bg-black">
            {video.thumbnail_url ? (
              <img
                src={resolveMediaUrl(video.thumbnail_url)}
                alt={video.title}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center">
                <Film className="h-4 w-4 text-white/20" />
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-xs font-semibold text-white">{video.title}</h3>
            <div className="mt-1 flex items-center gap-2">
              {isCurrentlyPrivate ? (
                <span className="rounded bg-yellow-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-yellow-300">
                  Hidden / Private
                </span>
              ) : currentVisibility === 'age_restricted' ? (
                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                  18+ Restricted
                </span>
              ) : (
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                  Public
                </span>
              )}
              <span className="text-[10px] text-white/40">
                {video.view_count} views · {video.like_count} likes
              </span>
            </div>
          </div>
        </div>

          {/* View Mode: Menu */}
        {mode === 'menu' && (
          <div className="space-y-2">
            {isScheduledFuture && video.publish_at && (
              <button
                type="button"
                disabled={loading}
                onClick={() => void handlePublishScheduledNow()}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-accent/30 bg-accent/10 p-3 text-left transition hover:bg-accent/15 disabled:opacity-50"
              >
                <div className="flex items-center gap-2.5">
                  <CalendarClock className="h-4 w-4 shrink-0 text-accent" />
                  <div>
                    <div className="text-xs font-semibold text-white">
                      Scheduled for {new Date(video.publish_at).toLocaleString()}
                    </div>
                    <div className="text-[11px] text-white/55">Tap to publish immediately</div>
                  </div>
                </div>
                <span className="shrink-0 rounded-full bg-accent px-2.5 py-1 text-[10px] font-semibold text-white">
                  Publish Now
                </span>
              </button>
            )}

            {/* Audience Visibility Selector */}
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
              <div className="mb-2 text-xs font-medium text-white/60">Audience Visibility</div>
              <div className="grid grid-cols-3 gap-1.5">
                {([
                  { value: 'public', label: 'Public' },
                  { value: 'age_restricted', label: '18+ Only' },
                  { value: 'private', label: 'Private' },
                ] as const).map((opt) => {
                  const active = currentVisibility === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={loading}
                      onClick={() => void handleSelectVisibility(opt.value)}
                      className={`rounded-lg py-2 text-xs font-semibold transition ${
                        active
                          ? 'border border-accent bg-accent/20 text-white'
                          : 'border border-white/10 bg-surface-elevated text-white/60 hover:text-white'
                      } disabled:opacity-50`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Toggle Visibility */}
            <button
              type="button"
              disabled={loading}
              onClick={handleToggleVisibility}
              className="flex w-full items-start gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-left transition hover:bg-white/[0.07] disabled:opacity-50"
            >
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white">
                {isCurrentlyPrivate ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-white">
                  {isCurrentlyPrivate ? 'Make Public' : 'Hide from Public'}
                </div>
                <div className="mt-0.5 text-xs text-white/50">
                  {isCurrentlyPrivate
                    ? 'Restore to public feed and search results.'
                    : 'Only you can view this video. Removed from feeds and search.'}
                </div>
              </div>
            </button>

            {/* Video Insights */}
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleOpenInsights()}
              className="flex w-full items-start gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-left transition hover:bg-white/[0.07] disabled:opacity-50"
            >
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent">
                <BarChart3 className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-white">Video Insights</div>
                <div className="mt-0.5 text-xs text-white/50">
                  Impressions, completion rate, saves, and shares.
                </div>
              </div>
            </button>

            {/* Comments Toggle */}
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleToggleComments()}
              className="flex w-full items-start gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-left transition hover:bg-white/[0.07] disabled:opacity-50"
            >
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white">
                {commentsEnabled ? <MessageCircleOff className="h-4 w-4" /> : <MessageCircle className="h-4 w-4" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-white">
                  {commentsEnabled ? 'Turn Off Comments' : 'Turn On Comments'}
                </div>
                <div className="mt-0.5 text-xs text-white/50">
                  {commentsEnabled
                    ? 'Stop new comments from being posted on this reel.'
                    : 'Allow viewers to comment on this reel again.'}
                </div>
              </div>
            </button>

            {/* Edit Details */}
            <button
              type="button"
              disabled={loading}
              onClick={() => setMode('edit')}
              className="flex w-full items-start gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-left transition hover:bg-white/[0.07] disabled:opacity-50"
            >
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white">
                <Pencil className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-white">Edit Title & Caption</div>
                <div className="mt-0.5 text-xs text-white/50">
                  Update title, description, and hashtags.
                </div>
              </div>
            </button>

            {/* Delete Video */}
            <button
              type="button"
              disabled={loading}
              onClick={() => setMode('confirm_delete')}
              className="flex w-full items-start gap-3 rounded-xl border border-red-500/20 bg-red-500/[0.06] p-3 text-left transition hover:bg-red-500/[0.12] disabled:opacity-50"
            >
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-500/20 text-red-400">
                <Trash2 className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-red-400">Delete Video</div>
                <div className="mt-0.5 text-xs text-red-300/60">
                  Permanently remove this video from Pulse.
                </div>
              </div>
            </button>
          </div>
        )}

        {/* View Mode: Insights */}
        {mode === 'insights' && (
          <div className="space-y-3">
            {loadingInsights ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-6 w-6 animate-spin text-accent" />
              </div>
            ) : insights ? (
              <>
                {(insights.small_creator_boost_active || insights.hidden_audience_eligible) && (
                  <div className="flex items-center gap-2 rounded-xl border border-accent/25 bg-accent/10 px-3 py-2 text-xs text-white/85">
                    <Sparkles className="h-4 w-4 shrink-0 text-accent" />
                    <span>
                      {insights.small_creator_boost_active
                        ? 'Eligible for Small-Creator Discovery Boost (<20 views)'
                        : 'Eligible for Hidden Audience Top-10% Boost (<50 views)'}
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-xl bg-surface-elevated p-3 text-center">
                    <p className="text-lg font-bold tabular-nums text-white">{insights.impressions}</p>
                    <p className="text-[10px] text-white/45">Impressions</p>
                  </div>
                  <div className="rounded-xl bg-surface-elevated p-3 text-center">
                    <p className="text-lg font-bold tabular-nums text-white">{insights.views}</p>
                    <p className="text-[10px] text-white/45">Views</p>
                  </div>
                  <div className="rounded-xl bg-surface-elevated p-3 text-center">
                    <p className="text-lg font-bold tabular-nums text-accent">
                      {Math.round(insights.completion_rate * 100)}%
                    </p>
                    <p className="text-[10px] text-white/45">Watched Full</p>
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-2">
                  <div className="rounded-xl bg-surface-elevated p-2.5 text-center">
                    <p className="text-sm font-bold tabular-nums text-white">{insights.likes}</p>
                    <p className="text-[10px] text-white/45">Likes</p>
                  </div>
                  <div className="rounded-xl bg-surface-elevated p-2.5 text-center">
                    <p className="text-sm font-bold tabular-nums text-white">{insights.saves}</p>
                    <p className="text-[10px] text-white/45">Saves</p>
                  </div>
                  <div className="rounded-xl bg-surface-elevated p-2.5 text-center">
                    <p className="text-sm font-bold tabular-nums text-white">{insights.shares}</p>
                    <p className="text-[10px] text-white/45">Shares</p>
                  </div>
                  <div className="rounded-xl bg-surface-elevated p-2.5 text-center">
                    <p className="text-sm font-bold tabular-nums text-white">{insights.comments}</p>
                    <p className="text-[10px] text-white/45">Comments</p>
                  </div>
                </div>
              </>
            ) : null}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setMode('menu')}
                className="rounded-xl bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/15"
              >
                Back
              </button>
            </div>
          </div>
        )}

        {/* View Mode: Edit */}
        {mode === 'edit' && (
          <form onSubmit={handleSaveDetails} className="space-y-3">
            <div>
              <label htmlFor="creator-edit-title" className="mb-1 block text-xs font-medium text-white/70">
                Title
              </label>
              <input
                id="creator-edit-title"
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                maxLength={100}
                required
                className="w-full rounded-xl bg-surface-elevated px-3 py-2.5 text-sm text-white placeholder-white/30 outline-none ring-1 ring-white/15 focus:ring-accent"
                placeholder="Video title"
              />
            </div>

            <div>
              <label htmlFor="creator-edit-description" className="mb-1 block text-xs font-medium text-white/70">
                Caption / Description
              </label>
              <textarea
                id="creator-edit-description"
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                rows={3}
                maxLength={500}
                className="w-full rounded-xl bg-surface-elevated px-3 py-2 text-sm text-white placeholder-white/30 outline-none ring-1 ring-white/15 focus:ring-accent resize-none"
                placeholder="Add hashtags with # (e.g. #ghana #dance)"
              />
            </div>

            {video.media_type !== 'carousel' && (
              <div className="flex items-center justify-between rounded-xl bg-surface-elevated px-3 py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <Captions className="h-4 w-4 shrink-0 text-white/60" />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-white">
                      {video.captions_url ? 'Subtitles attached (.vtt)' : 'Subtitles (.vtt)'}
                    </p>
                    <p className="truncate text-[10px] text-white/45">
                      {video.captions_url ? 'Native closed captions enabled' : 'Optional WebVTT file'}
                    </p>
                  </div>
                </div>
                <input
                  ref={captionsInputRef}
                  type="file"
                  accept=".vtt,text/vtt"
                  onChange={(e) => void handleAttachCaptions(e)}
                  className="hidden"
                />
                <div className="flex shrink-0 items-center gap-1.5">
                  {video.captions_url && (
                    <button
                      type="button"
                      disabled={captionsUploading}
                      onClick={() => void handleRemoveCaptions()}
                      className="rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white/70 hover:text-white"
                    >
                      Remove
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={captionsUploading}
                    onClick={() => captionsInputRef.current?.click()}
                    className="rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-white/15"
                  >
                    {captionsUploading ? 'Uploading…' : video.captions_url ? 'Replace' : 'Attach .vtt'}
                  </button>
                </div>
              </div>
            )}

            <div className="mt-4 flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={loading}
                onClick={() => setMode('menu')}
                className="rounded-xl px-4 py-2.5 text-xs font-semibold text-white/60 hover:text-white"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={loading || !editTitle.trim()}
                className="flex items-center gap-1.5 rounded-xl bg-accent px-5 py-2.5 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
              >
                {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save Changes
              </button>
            </div>
          </form>
        )}

        {/* View Mode: Confirm Delete */}
        {mode === 'confirm_delete' && (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-red-500/30 bg-red-950/30 p-3 text-red-200">
              <AlertTriangle className="h-5 w-5 shrink-0 text-red-400 mt-0.5" />
              <div className="text-xs leading-relaxed">
                This action is <strong>permanent</strong> and cannot be undone. The video file,
                comments, and all associated likes will be completely deleted.
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={loading}
                onClick={() => setMode('menu')}
                className="rounded-xl px-4 py-2.5 text-xs font-semibold text-white/60 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={handleConfirmDelete}
                className="flex items-center gap-1.5 rounded-xl bg-red-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Delete Permanently
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
