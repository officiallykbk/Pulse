import { useEffect, useRef, useState } from 'react';
import { accountSupabase, supabase } from '@/services/supabase';
import { sessionService } from '@/services/session';
import {
  extractVideoMetadataAndThumbnail,
  uploadThumbnailBlob,
  uploadVideoFile,
  validateImageFile,
  validateVideoDuration,
  validateVideoFile,
  type UploadProgress,
} from '@/services/videoUpload';
import type { Video, VideoVisibility } from '@/types';

export type UploadMode = 'file' | 'url';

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
  useEffect(() => () => {
    const controller = abortControllerRef.current;
    abortControllerRef.current = null;
    controller?.abort();
    if (customPosterUrlRef.current) {
      URL.revokeObjectURL(customPosterUrlRef.current);
      customPosterUrlRef.current = null;
    }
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
      const isFileUploaded = mode === 'file' && !!selectedFile;

      if (isFileUploaded && selectedFile) {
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
      setStatusMessage(visibility === 'private' ? 'Saving private video...' : 'Publishing video...');
      const user = sessionService.getSnapshot().user || (await supabase.auth?.getUser?.())?.data?.user;
      if (!user) throw new Error('Please sign in before uploading.');
      abortController.signal.throwIfAborted();

      const client = accountSupabase || supabase;
      const isActive = visibility !== 'private';
      const isDirectHls = !isFileUploaded && finalVideoUrl.toLowerCase().includes('.m3u8');
      const newVideoId = crypto.randomUUID();
      const videoRecord = {
        id: newVideoId,
        title: title.trim(),
        description: description.trim() || null,
        tags: [...new Set([...(title.match(/#[\p{L}\p{N}_]+/gu) ?? []), ...(description.match(/#[\p{L}\p{N}_]+/gu) ?? [])]
          .map((tag) => tag.replace(/^#/, '').toLowerCase()))],
        video_url: finalVideoUrl,
        raw_video_url: finalVideoUrl,
        ...(isDirectHls ? { hls_master_url: finalVideoUrl } : {}),
        status: 'published' as const,
        is_active: isActive,
        visibility,
        comments_enabled: commentsEnabled,
        audio_track_id: initialSound?.audioTrackId || `orig:${newVideoId}`,
        audio_title: initialSound?.audioTitle || 'Original sound',
        thumbnail_url: finalThumbnailUrl,
        duration_seconds: duration ? parseInt(duration, 10) : 0,
        uploader_id: user.id,
      };
      const { error: insertError } = await client.from('videos').insert(videoRecord);
      abortController.signal.throwIfAborted();

      if (insertError) {
        throw new Error(insertError.message);
      }

      setSuccess(true);
      setTitle('');
      setDescription('');
      setVideoUrl('');
      setThumbnailUrl('');
      setDuration('');
      setVisibility('public');
      setCommentsEnabled(true);
      setCoverTimestamp(1);
      if (customPosterUrlRef.current) {
        URL.revokeObjectURL(customPosterUrlRef.current);
        customPosterUrlRef.current = null;
      }
      setSelectedFile(null);
      setPreviewThumbnail(null);
      setThumbnailBlob(null);
      setUploadProgress(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (posterInputRef.current) posterInputRef.current.value = '';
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
