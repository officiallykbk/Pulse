import { AlertCircle, CalendarClock, Check, Film, Images, Link2, Music2, Plus, ShieldAlert, Trash2, Upload, X } from 'lucide-react';
import { isPhotoCarouselsEnabled, isScheduledPublishEnabled } from '@/config/features';
import { SmartHashtagInput } from '@/components/SmartHashtagInput';
import { MAX_CAROUSEL_SLIDES } from '@/services/carouselUpload';
import { UploadDropzone } from './upload/UploadDropzone';
import { UploadVisibilitySelector } from './upload/UploadVisibilitySelector';
import { useVideoUploadForm } from './upload/useVideoUploadForm';
import type { Video } from '@/types';

interface UploadScreenProps {
  onUploaded: (video: Video) => void;
  initialSound?: { audioTrackId: string; audioTitle?: string | null } | null;
  onClearSound?: () => void;
}

/** Video & photo carousel upload screen supporting local files, drafts, scheduling, and direct URLs. */
export function UploadScreen({ onUploaded, initialSound, onClearSound }: UploadScreenProps) {
  const carouselsEnabled = isPhotoCarouselsEnabled();
  const {
    mode,
    setMode,
    title,
    setTitle,
    description,
    setDescription,
    videoUrl,
    setVideoUrl,
    thumbnailUrl,
    setThumbnailUrl,
    duration,
    setDuration,
    visibility,
    setVisibility,
    commentsEnabled,
    setCommentsEnabled,
    scheduleEnabled,
    setScheduleEnabled,
    scheduledAt,
    setScheduledAt,
    carouselPhotos,
    carouselInputRef,
    handleCarouselFilesChange,
    handleRemoveCarouselPhoto,
    drafts,
    draftsOpen,
    setDraftsOpen,
    handleSaveDraft,
    handleLoadDraft,
    handleDeleteDraft,
    coverTimestamp,
    handleScrubCover,
    isBanned,
    banReason,
    selectedFile,
    previewThumbnail,
    thumbnailBlob,
    uploadProgress,
    isDragging,
    fileInputRef,
    posterInputRef,
    submitting,
    statusMessage,
    success,
    error,
    setError,
    handleFileChange,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    handleClearFile,
    handleCustomPosterChange,
    handleCancelUpload,
    handleSubmit,
  } = useVideoUploadForm(onUploaded, initialSound);

  const canSaveDraft = !submitting && Boolean(title.trim() || description.trim());

  const primaryButtonLabel = isBanned
    ? 'Uploads Suspended'
    : submitting
    ? (statusMessage ?? 'Uploading...')
    : scheduleEnabled && scheduledAt
    ? 'Schedule Post'
    : mode === 'carousel'
    ? (visibility === 'private' ? 'Save Private Photos' : 'Publish Photos')
    : visibility === 'private'
    ? 'Save Private Video'
    : 'Publish Video';

  return (
    <div className="h-full overflow-y-auto overscroll-y-contain bg-black px-4 pt-8 pb-24">
      <div className="mx-auto max-w-sm">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h1 className="text-2xl font-bold text-white">Upload Video</h1>
          {drafts.length > 0 && (
            <button
              type="button"
              onClick={() => setDraftsOpen((open) => !open)}
              className="rounded-full bg-surface-raised px-3 py-1 text-xs font-semibold text-white/75 hover:bg-surface-elevated hover:text-white"
            >
              Drafts ({drafts.length})
            </button>
          )}
        </div>
        <p className="mb-6 text-xs text-white/50">Share short reels or photo slides with the Pulse community</p>

        {draftsOpen && drafts.length > 0 && (
          <div className="mb-5 space-y-2 rounded-xl border border-white/10 bg-surface-raised p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white/70">Saved drafts on this device</span>
              <button
                type="button"
                onClick={() => setDraftsOpen(false)}
                className="text-xs text-white/45 hover:text-white"
              >
                Close
              </button>
            </div>
            {drafts.map((d) => (
              <div
                key={d.id}
                className="flex items-center justify-between gap-2 rounded-lg bg-surface-elevated px-3 py-2"
              >
                <button
                  type="button"
                  onClick={() => handleLoadDraft(d)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="truncate text-xs font-semibold text-white">
                    {d.title || 'Untitled draft'}
                  </p>
                  <p className="truncate text-[10px] text-white/45">
                    {new Date(d.updatedAt).toLocaleDateString()}
                    {d.description ? ` · ${d.description}` : ''}
                  </p>
                </button>
                <button
                  type="button"
                  aria-label="Delete draft"
                  onClick={() => void handleDeleteDraft(d.id)}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white/40 hover:bg-white/10 hover:text-error"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {initialSound && (
          <div className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-accent/25 bg-accent/10 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2 text-xs text-white">
              <Music2 className="h-3.5 w-3.5 shrink-0 text-accent" />
              <span className="truncate">
                Using sound: <strong>{initialSound.audioTitle?.trim() || 'Original sound'}</strong>
              </span>
            </div>
            {onClearSound && (
              <button
                type="button"
                onClick={onClearSound}
                aria-label="Remove sound"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-white/60 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        {/* Upload Mode Selector */}
        <div className="mb-6 flex rounded-xl bg-surface-raised p-1">
          <button
            type="button"
            onClick={() => setMode('file')}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
              mode === 'file' ? 'bg-accent text-white shadow-sm' : 'text-white/60 hover:text-white'
            }`}
          >
            <Film className="h-3.5 w-3.5" />
            File Upload
          </button>
          {carouselsEnabled && (
            <button
              type="button"
              onClick={() => setMode('carousel')}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
                mode === 'carousel' ? 'bg-accent text-white shadow-sm' : 'text-white/60 hover:text-white'
              }`}
            >
              <Images className="h-3.5 w-3.5" />
              Photos
            </button>
          )}
          <button
            type="button"
            onClick={() => setMode('url')}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
              mode === 'url' ? 'bg-accent text-white shadow-sm' : 'text-white/60 hover:text-white'
            }`}
          >
            <Link2 className="h-3.5 w-3.5" />
            Direct URL
          </button>
        </div>

        {isBanned && (
          <div className="mb-4 flex items-start gap-3 rounded-card border border-error/30 bg-error/15 p-4 text-left">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-error" />
            <div>
              <p className="text-sm font-semibold text-error">Account Suspended</p>
              <p className="mt-1 text-xs text-white/70">
                {banReason ? `Reason: ${banReason}` : 'Your account has been restricted from uploading content by platform administrators.'}
              </p>
            </div>
          </div>
        )}

        {success && (
          <div className="mb-4 flex items-center gap-3 rounded-card bg-success/15 px-4 py-3">
            <Check className="h-5 w-5 text-success" />
            <div className="text-left">
              <span className="block text-sm font-semibold text-success">
                {mode === 'carousel' ? 'Photos published!' : 'Video published!'}
              </span>
              <span className="block text-xs text-white/60">Manage visibility or details anytime in My Videos.</span>
            </div>
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-card border border-error/30 bg-error/15 p-3.5 text-left">
            <div className="flex items-center gap-3">
              <AlertCircle className="h-5 w-5 shrink-0 text-error" />
              <span className="text-sm font-medium text-error">{error}</span>
            </div>
            {(selectedFile || carouselPhotos.length > 0 || (mode === 'url' && videoUrl.trim())) && (
              <div className="mt-2.5 flex justify-end">
                <button
                  type="button"
                  onClick={(e) => {
                    setError(null);
                    void handleSubmit(e);
                  }}
                  className="rounded-lg bg-error/20 px-3 py-1 text-xs font-semibold text-error hover:bg-error/30"
                >
                  Retry Upload
                </button>
              </div>
            )}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {mode === 'file' ? (
            <UploadDropzone
              selectedFile={selectedFile}
              previewThumbnail={previewThumbnail}
              thumbnailBlob={thumbnailBlob}
              duration={duration}
              coverTimestamp={coverTimestamp}
              uploadProgress={uploadProgress}
              statusMessage={statusMessage}
              isDragging={isDragging}
              submitting={submitting}
              fileInputRef={fileInputRef}
              posterInputRef={posterInputRef}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={(e) => void handleDrop(e)}
              onFileChange={(e) => void handleFileChange(e)}
              onClearFile={handleClearFile}
              onCustomPosterChange={handleCustomPosterChange}
              onScrubCover={(s) => void handleScrubCover(s)}
              onCancelUpload={handleCancelUpload}
            />
          ) : mode === 'carousel' ? (
            <div className="rounded-xl border border-white/10 bg-surface-raised p-3.5">
              <input
                ref={carouselInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                onChange={handleCarouselFilesChange}
                className="hidden"
                data-testid="carousel-file-input"
              />
              {carouselPhotos.length === 0 ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => carouselInputRef.current?.click()}
                  className="flex w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-white/15 py-8 text-center transition hover:border-white/30"
                >
                  <Images className="h-7 w-7 text-white/40" />
                  <span className="text-xs font-semibold text-white">Select up to {MAX_CAROUSEL_SLIDES} photos</span>
                  <span className="text-[11px] text-white/45">Auto-compressed to fast WebP for 2G/3G</span>
                </button>
              ) : (
                <div>
                  <div className="mb-2 flex items-center justify-between text-xs text-white/60">
                    <span>{carouselPhotos.length} / {MAX_CAROUSEL_SLIDES} photos</span>
                    {carouselPhotos.length < MAX_CAROUSEL_SLIDES && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => carouselInputRef.current?.click()}
                        className="inline-flex items-center gap-1 font-semibold text-accent hover:underline"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add more
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {carouselPhotos.map((photo, idx) => (
                      <div
                        key={photo.id}
                        className="relative aspect-[3/4] overflow-hidden rounded-lg bg-black ring-1 ring-white/10"
                      >
                        {photo.previewUrl ? (
                          <img
                            src={photo.previewUrl}
                            alt={`Slide ${idx + 1}`}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-[10px] text-white/45">
                            #{idx + 1}
                          </div>
                        )}
                        <button
                          type="button"
                          disabled={submitting}
                          aria-label={`Remove photo ${idx + 1}`}
                          onClick={() => handleRemoveCarouselPhoto(photo.id)}
                          className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-white/80 hover:text-white"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div>
              <label className="mb-1.5 block text-sm font-medium text-white/80">Video URL</label>
              <input
                type="url"
                value={videoUrl}
                onChange={(e) => setVideoUrl(e.target.value)}
                required={mode === 'url'}
                className="w-full rounded-lg bg-surface-raised px-4 py-3 text-white placeholder-white/30 outline-none ring-1 ring-white/10 focus:ring-accent"
                placeholder="https://cdn.example.com/video.mp4 or .m3u8"
              />
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-sm font-medium text-white/80">Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              className="w-full rounded-lg bg-surface-raised px-4 py-3 text-white placeholder-white/30 outline-none ring-1 ring-white/10 focus:ring-accent"
              placeholder="Give your video a catchy title"
            />
          </div>

          <SmartHashtagInput
            description={description}
            onChangeDescription={setDescription}
            title={title}
            disabled={submitting}
          />

          <UploadVisibilitySelector
            visibility={visibility}
            onChange={setVisibility}
          />

          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-surface-raised px-3.5 py-2.5">
            <div>
              <span className="block text-xs font-semibold text-white">Allow comments</span>
              <span className="block text-[11px] text-white/45">Viewers can comment &amp; reply on this reel</span>
            </div>
            <input
              type="checkbox"
              checked={commentsEnabled}
              onChange={(e) => setCommentsEnabled(e.target.checked)}
              disabled={submitting}
              className="h-4 w-4 accent-accent"
            />
          </label>

          {isScheduledPublishEnabled() && visibility !== 'private' && (
            <div className="rounded-xl border border-white/10 bg-surface-raised px-3.5 py-2.5">
              <label className="flex cursor-pointer items-center justify-between">
                <div className="flex items-center gap-2">
                  <CalendarClock className="h-4 w-4 text-white/55" />
                  <div>
                    <span className="block text-xs font-semibold text-white">Schedule for later</span>
                    <span className="block text-[11px] text-white/45">Auto-publishes at your chosen date &amp; time</span>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={scheduleEnabled}
                  onChange={(e) => setScheduleEnabled(e.target.checked)}
                  disabled={submitting}
                  className="h-4 w-4 accent-accent"
                />
              </label>
              {scheduleEnabled && (
                <input
                  type="datetime-local"
                  value={scheduledAt}
                  onChange={(e) => setScheduledAt(e.target.value)}
                  disabled={submitting}
                  aria-label="Scheduled publish date and time"
                  required={scheduleEnabled}
                  className="mt-2.5 w-full rounded-lg bg-surface-elevated px-3 py-2 text-xs text-white outline-none ring-1 ring-white/10 focus:ring-accent"
                />
              )}
            </div>
          )}

          {mode === 'url' && (
            <>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-white/80">Thumbnail URL</label>
                <input
                  type="url"
                  value={thumbnailUrl}
                  onChange={(e) => setThumbnailUrl(e.target.value)}
                  className="w-full rounded-lg bg-surface-raised px-4 py-3 text-white placeholder-white/30 outline-none ring-1 ring-white/10 focus:ring-accent"
                  placeholder="https://cdn.example.com/poster.jpg"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-medium text-white/80">Duration (seconds)</label>
                <input
                  type="number"
                  value={duration}
                  onChange={(e) => setDuration(e.target.value)}
                  className="w-full rounded-lg bg-surface-raised px-4 py-3 text-white placeholder-white/30 outline-none ring-1 ring-white/10 focus:ring-accent"
                  placeholder="30"
                />
              </div>
            </>
          )}

          <button
            type="submit"
            disabled={submitting || isBanned}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-accent py-3.5 font-semibold text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Upload className="h-5 w-5" />
            {primaryButtonLabel}
          </button>

          {canSaveDraft && (
            <button
              type="button"
              onClick={() => void handleSaveDraft()}
              className="w-full py-1.5 text-center text-xs font-semibold text-white/50 transition hover:text-white"
            >
              Save draft on this device
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
