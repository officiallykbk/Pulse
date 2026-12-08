import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { accountSupabase, supabase } from '@/services/supabase';
import { sessionService } from '@/services/session';
import {
  MAX_CAROUSEL_SLIDES,
  uploadCarouselSlide,
} from '@/services/carouselUpload';
import {
  deleteUploadDraft,
  listUploadDrafts,
  saveUploadDraft,
  type UploadDraft,
} from '@/services/uploadDraftsService';
import {
  extractVideoMetadataAndThumbnail,
  uploadThumbnailBlob,
  uploadVideoFile,
  validateImageFile,
  validateVideoDuration,
  validateVideoFile,
  type UploadProgress,
} from '@/services/videoUpload';
import type { CarouselSlide, Video, VideoVisibility } from '@/types';

export type UploadMode = 'file' | 'carousel' | 'url';

export interface SelectedCarouselPhoto {
  id: string;
  file: File;
  previewUrl: string;
}

/** Manages state, validation, metadata extraction, and submission for the video upload form. */
export function useVideoUploadForm(
  onUploaded: (video: Video) => void,
  initialSound?: { audioTrackId: string; audioTitle?: string | null } | null
) {
  const [mode, setMode] = useState<UploadMode>('file');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [thumbnailUrl, setThumbnailUrl] = useState('');
  const [duration, setDuration] = useState('');
  const [visibility, setVisibility] = useState<VideoVisibility>('public');
  const [commentsEnabled, setCommentsEnabled] = useState(true);
  const [coverTimestamp, setCoverTimestamp] = useState(1);
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduledAt, setScheduledAt] = useState('');

  const [carouselPhotos, setCarouselPhotos] = useState<SelectedCarouselPhoto[]>([]);
  const carouselInputRef = useRef<HTMLInputElement>(null);

  const [drafts, setDrafts] = useState<UploadDraft[]>([]);
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [draftsOpen, setDraftsOpen] = useState(false);

  const [isBanned, setIsBanned] = useState(false);
  const [banReason, setBanReason] = useState<string | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewThumbnail, setPreviewThumbnail] = useState<string | null>(null);
  const [thumbnailBlob, setThumbnailBlob] = useState<Blob | null>(null);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const posterInputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const scrubRequestIdRef = useRef(0);
  const customPosterUrlRef = useRef<string | null>(null);
  const carouselPhotosRef = useRef<SelectedCarouselPhoto[]>([]);
  carouselPhotosRef.current = carouselPhotos;

  useEffect(() => () => {
    const controller = abortControllerRef.current;
    abortControllerRef.current = null;
    controller?.abort();
    if (customPosterUrlRef.current) {
      URL.revokeObjectURL(customPosterUrlRef.current);
      customPosterUrlRef.current = null;
    }
    carouselPhotosRef.current.forEach((p) => {
      if (p.previewUrl.startsWith('blob:')) URL.revokeObjectURL(p.previewUrl);
    });
  }, []);

  useEffect(() => {
    let active = true;
    const resolveAndLoadDrafts = async () => {
      const uid =
        sessionService.getSnapshot().user?.id ??
        (await supabase.auth?.getUser?.().catch(() => ({ data: { user: null } })))?.data?.user?.id ??
        null;
      const items = await listUploadDrafts(uid);
      if (active) setDrafts(items);
    };
    void resolveAndLoadDrafts();
    return () => {
      active = false;
    };
  }, []);

  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const checkBan = async () => {
      const user = sessionService.getSnapshot().user || (await supabase.auth?.getUser?.())?.data?.user;
      if (user) {
        supabase
          .from('profiles')
          .select('is_banned, ban_reason')
          .eq('id', user.id)
          .maybeSingle()
          .then(({ data }) => {
            if (data?.is_banned) {
              setIsBanned(true);
              setBanReason(data.ban_reason || null);
            }
          });
      }
    };
    void checkBan();
  }, []);

  const handleClearFile = () => {
    if (submitting) return;
    scrubRequestIdRef.current += 1;
    if (customPosterUrlRef.current) {
      URL.revokeObjectURL(customPosterUrlRef.current);
      customPosterUrlRef.current = null;
    }
    setSelectedFile(null);
    setPreviewThumbnail(null);
    setThumbnailBlob(null);
    setCoverTimestamp(1);
    setUploadProgress(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (posterInputRef.current) posterInputRef.current.value = '';
  };

  const processFile = async (file: File) => {
    setError(null);
    const validation = validateVideoFile(file);
    if (!validation.valid) {
      setError(validation.error);
      return;
    }

    setSelectedFile(file);
    setStatusMessage('Analyzing video & extracting preview...');

    try {
      const meta = await extractVideoMetadataAndThumbnail(file);
      if (meta.durationSeconds > 0) {
        const durationValidation = validateVideoDuration(meta.durationSeconds);
        if (!durationValidation.valid) {
          setError(durationValidation.error);
          handleClearFile();
          return;
        }
        setDuration(String(meta.durationSeconds));
      }
      if (meta.thumbnailDataUrl) setPreviewThumbnail(meta.thumbnailDataUrl);
      if (meta.thumbnailBlob) setThumbnailBlob(meta.thumbnailBlob);
      if (!title.trim()) {
        const autoTitle = file.name.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' ');
        setTitle(autoTitle.charAt(0).toUpperCase() + autoTitle.slice(1));
      }
    } catch (err) {
      console.warn('Metadata extraction warning:', err);
    } finally {
      setStatusMessage(null);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) await processFile(file);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (abortControllerRef.current) return;
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) await processFile(file);
  };

  const handleCustomPosterChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    const validation = validateImageFile(file);
    if (!validation.valid) {
      setError(validation.error);
      return;
    }
    setThumbnailBlob(file);
    try {
      if (customPosterUrlRef.current) {
        URL.revokeObjectURL(customPosterUrlRef.current);
      }
      const url = URL.createObjectURL(file);
      customPosterUrlRef.current = url;
      setPreviewThumbnail(url);
    } catch {
      // In headless / mock environments
    }
  };

  const handleScrubCover = async (seconds: number) => {
    setCoverTimestamp(seconds);
    if (!selectedFile) return;
    const reqId = ++scrubRequestIdRef.current;
    try {
      const meta = await extractVideoMetadataAndThumbnail(selectedFile, seconds);
      if (reqId !== scrubRequestIdRef.current) return;
      if (customPosterUrlRef.current) {
        URL.revokeObjectURL(customPosterUrlRef.current);
        customPosterUrlRef.current = null;
      }
      if (meta.thumbnailDataUrl) setPreviewThumbnail(meta.thumbnailDataUrl);
      if (meta.thumbnailBlob) setThumbnailBlob(meta.thumbnailBlob);
    } catch {
      // Non-blocking in headless environments
    }
  };

  const handleCancelUpload = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setSubmitting(false);
    setStatusMessage(null);
    setUploadProgress(null);
    setError('Upload cancelled.');
  };

  const handleCarouselFilesChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setError(null);

    const remainingSlots = MAX_CAROUSEL_SLIDES - carouselPhotos.length;
    if (remainingSlots <= 0) {
      setError(`You can include up to ${MAX_CAROUSEL_SLIDES} photos per post.`);
      return;
    }

    const accepted: SelectedCarouselPhoto[] = [];
    for (const file of files.slice(0, remainingSlots)) {
      const check = validateImageFile(file);
      if (!check.valid) {
        setError(check.error);
        continue;
      }
      let previewUrl = '';
      try {
        previewUrl = URL.createObjectURL(file);
      } catch {
        previewUrl = '';
      }
      accepted.push({
        id: crypto.randomUUID(),
        file,
        previewUrl,
      });
    }

    if (accepted.length > 0) {
      setCarouselPhotos((prev) => [...prev, ...accepted]);
      if (!title.trim()) {
        const autoTitle = accepted[0].file.name.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' ');
        setTitle(autoTitle.charAt(0).toUpperCase() + autoTitle.slice(1));
      }
    }
    if (carouselInputRef.current) carouselInputRef.current.value = '';
  };

  const handleRemoveCarouselPhoto = (photoId: string) => {
    setCarouselPhotos((prev) => {
      const target = prev.find((p) => p.id === photoId);
      if (target?.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((p) => p.id !== photoId);
    });
  };

  const getDraftOwnerId = useCallback(async () => {
    return (
      sessionService.getSnapshot().user?.id ??
      (await supabase.auth?.getUser?.().catch(() => ({ data: { user: null } })))?.data?.user?.id ??
      null
    );
  }, []);

  const handleSaveDraft = useCallback(async () => {
    if (!title.trim() && !description.trim()) return;
    const ownerId = await getDraftOwnerId();
    const saved = await saveUploadDraft(
      {
        id: activeDraftId ?? undefined,
        title: title.trim(),
        description,
        visibility,
        commentsEnabled,
        mode,
        videoUrl,
        thumbnailUrl,
        duration,
        coverTimestamp,
        scheduledAt: scheduleEnabled ? scheduledAt : '',
      },
      ownerId
    );
    setActiveDraftId(saved.id);
    setDrafts(await listUploadDrafts(ownerId));
    toast.success('Draft saved on this device');
  }, [
    getDraftOwnerId,
    activeDraftId,
    title,
    description,
    visibility,
    commentsEnabled,
    mode,
    videoUrl,
    thumbnailUrl,
    duration,
    coverTimestamp,
    scheduleEnabled,
    scheduledAt,
  ]);

  const handleLoadDraft = useCallback((draft: UploadDraft) => {
    setActiveDraftId(draft.id);
    setMode(draft.mode);
    setTitle(draft.title);
    setDescription(draft.description);
    setVisibility(draft.visibility);
    setCommentsEnabled(draft.commentsEnabled);
    setVideoUrl(draft.videoUrl);
    setThumbnailUrl(draft.thumbnailUrl);
    setDuration(draft.duration);
    setCoverTimestamp(draft.coverTimestamp || 1);
    if (draft.scheduledAt) {
      setScheduleEnabled(true);
      setScheduledAt(draft.scheduledAt);
    } else {
      setScheduleEnabled(false);
      setScheduledAt('');
    }
    setDraftsOpen(false);
    if (draft.mode === 'carousel' || (draft.mode === 'file' && !draft.videoUrl.trim())) {
      toast('Draft restored — please re-select your media before publishing.');
    } else {
      toast('Draft restored');
    }
  }, []);

  const handleDeleteDraft = useCallback(async (draftId: string) => {
    const ownerId = await getDraftOwnerId();
    await deleteUploadDraft(draftId, ownerId);
    if (activeDraftId === draftId) setActiveDraftId(null);
    const updated = await listUploadDrafts(ownerId);
    setDrafts(updated);
    if (updated.length === 0) setDraftsOpen(false);
  }, [activeDraftId, getDraftOwnerId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBanned) {
      setError(`Account suspended: ${banReason || 'You are not permitted to upload content.'}`);
      return;
    }

    if (!title.trim()) return;
    if (mode === 'url' && !videoUrl.trim()) return;
    if (mode === 'file' && !selectedFile && !videoUrl.trim()) {
      setError('Please select a video file or provide a video URL');
      return;
    }
    if (mode === 'carousel' && carouselPhotos.length === 0) {
      setError('Select at least one photo to share a carousel');
      return;
    }

    let resolvedPublishAt: string | null = null;
    if (scheduleEnabled && scheduledAt.trim()) {
      const parsedDate = new Date(scheduledAt);
      if (Number.isNaN(parsedDate.getTime()) || parsedDate.getTime() <= Date.now() + 60_000) {
        setError('Choose a scheduled time at least 2 minutes in the future');
        return;
      }
      resolvedPublishAt = parsedDate.toISOString();
    }

    if (duration) {
      const durNum = parseInt(duration, 10);
      const durCheck = validateVideoDuration(durNum);
      if (!durCheck.valid) {
        setError(durCheck.error);
        return;
      }
    }

    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    setSubmitting(true);
    setError(null);
    setSuccess(false);

    try {
      let finalVideoUrl = videoUrl.trim();
      let finalThumbnailUrl = thumbnailUrl.trim() || null;
      let uploadedCarouselSlides: CarouselSlide[] | null = null;
      const isFileUploaded = mode === 'file' && !!selectedFile;
      const isCarouselMode = mode === 'carousel';

      if (isCarouselMode) {
        const slides: CarouselSlide[] = [];
        for (let i = 0; i < carouselPhotos.length; i++) {
          abortController.signal.throwIfAborted();
          setStatusMessage(`Compressing & uploading photo ${i + 1} of ${carouselPhotos.length}...`);
          setUploadProgress({
            percentage: Math.round(((i + 0.5) / carouselPhotos.length) * 100),
            loadedBytes: i + 1,
            totalBytes: carouselPhotos.length,
          });
          const slide = await uploadCarouselSlide(carouselPhotos[i].file, i, abortController.signal);
          slides.push(slide);
        }
        uploadedCarouselSlides = slides;
        finalThumbnailUrl = slides[0]?.url || null;
        finalVideoUrl = slides[0]?.url || '';
      } else if (isFileUploaded && selectedFile) {
        setStatusMessage('Uploading video file to storage...');
        const { url: uploadedUrl } = await uploadVideoFile(selectedFile, {
          onProgress: (progress) => setUploadProgress(progress),
          signal: abortController.signal,
        });
        finalVideoUrl = uploadedUrl;

        if (thumbnailBlob) {
          setStatusMessage('Uploading thumbnail poster...');
          const uploadedPosterUrl = await uploadThumbnailBlob(thumbnailBlob, 'thumb', {
            onProgress: (progress) => setUploadProgress(progress),
            signal: abortController.signal,
          });
          if (uploadedPosterUrl) {
            finalThumbnailUrl = uploadedPosterUrl;
          }
        }
      }

      abortController.signal.throwIfAborted();
      setStatusMessage(
        resolvedPublishAt
          ? 'Scheduling post...'
          : visibility === 'private'
          ? 'Saving private post...'
          : 'Publishing...'
      );
      const user = sessionService.getSnapshot().user || (await supabase.auth?.getUser?.())?.data?.user;
      if (!user) throw new Error('Please sign in before uploading.');
      abortController.signal.throwIfAborted();

      const client = accountSupabase || supabase;
      const isFutureScheduled = Boolean(resolvedPublishAt && new Date(resolvedPublishAt).getTime() > Date.now());
      const isActive = visibility !== 'private' && !isFutureScheduled;
      const isDirectHls = !isFileUploaded && !isCarouselMode && finalVideoUrl.toLowerCase().includes('.m3u8');
      const newVideoId = crypto.randomUUID();
      const videoRecord = {
        id: newVideoId,
        title: title.trim(),
        description: description.trim() || null,
        tags: [...new Set([...(title.match(/#[\p{L}\p{N}_]+/gu) ?? []), ...(description.match(/#[\p{L}\p{N}_]+/gu) ?? [])]
          .map((tag) => tag.replace(/^#/, '').toLowerCase()))],
        video_url: finalVideoUrl,
        raw_video_url: isCarouselMode ? null : finalVideoUrl,
        ...(isDirectHls ? { hls_master_url: finalVideoUrl } : {}),
        ...(isCarouselMode
          ? {
              media_type: 'carousel' as const,
              carousel_images: uploadedCarouselSlides,
            }
          : {}),
        ...(resolvedPublishAt ? { publish_at: resolvedPublishAt } : {}),
        status: 'published' as const,
        is_active: isActive,
        visibility,
        comments_enabled: commentsEnabled,
        audio_track_id: initialSound?.audioTrackId || `orig:${newVideoId}`,
        audio_title: initialSound?.audioTitle || 'Original sound',
        thumbnail_url: finalThumbnailUrl,
        duration_seconds: isCarouselMode ? 0 : (duration ? parseInt(duration, 10) : 0),
        uploader_id: user.id,
      };
      const { error: insertError } = await client.from('videos').insert(videoRecord);
      abortController.signal.throwIfAborted();

      if (insertError) {
        throw new Error(insertError.message);
      }

      if (activeDraftId) {
        await deleteUploadDraft(activeDraftId, user.id).catch(() => {});
        setActiveDraftId(null);
        setDrafts(await listUploadDrafts(user.id).catch(() => []));
      }

      setSuccess(true);
      setTitle('');
      setDescription('');
      setVideoUrl('');
      setThumbnailUrl('');
      setDuration('');
      setVisibility('public');
      setCommentsEnabled(true);
      setScheduleEnabled(false);
      setScheduledAt('');
      setCoverTimestamp(1);
      if (customPosterUrlRef.current) {
        URL.revokeObjectURL(customPosterUrlRef.current);
        customPosterUrlRef.current = null;
      }
      carouselPhotos.forEach((p) => {
        if (p.previewUrl.startsWith('blob:')) URL.revokeObjectURL(p.previewUrl);
      });
      setCarouselPhotos([]);
      setSelectedFile(null);
      setPreviewThumbnail(null);
      setThumbnailBlob(null);
      setUploadProgress(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (posterInputRef.current) posterInputRef.current.value = '';
      if (carouselInputRef.current) carouselInputRef.current.value = '';
      onUploaded({ ...videoRecord, view_count: 0, like_count: 0, comment_count: 0, share_count: 0, created_at: new Date().toISOString() });
    } catch (err) {
      if (abortControllerRef.current !== abortController) return;
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Upload cancelled.');
      } else {
        setError(err instanceof Error ? err.message : 'Upload failed. Please check network connection and retry.');
      }
    } finally {
      if (abortControllerRef.current === abortController) {
        abortControllerRef.current = null;
        setSubmitting(false);
        setStatusMessage(null);
      }
    }
  };

  return {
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
  };
}
