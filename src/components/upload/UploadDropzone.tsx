import type { RefObject } from 'react';
import { Film, Image as ImageIcon, Upload, X } from 'lucide-react';
import type { UploadProgress } from '@/services/videoUpload';

interface UploadDropzoneProps {
  selectedFile: File | null;
  previewThumbnail: string | null;
  thumbnailBlob: Blob | null;
  duration: string;
  coverTimestamp?: number;
  uploadProgress: UploadProgress | null;
  statusMessage: string | null;
  isDragging: boolean;
  submitting: boolean;
  fileInputRef: RefObject<HTMLInputElement>;
  posterInputRef: RefObject<HTMLInputElement>;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
  onFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onClearFile: () => void;
  onCustomPosterChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onScrubCover?: (seconds: number) => void;
  onCancelUpload: () => void;
}

/** Drag-and-drop video file selector, preview card, custom poster picker, and progress bar. */
export function UploadDropzone({
  selectedFile,
  previewThumbnail,
  thumbnailBlob,
  duration,
  coverTimestamp = 1,
  uploadProgress,
  statusMessage,
  isDragging,
  submitting,
  fileInputRef,
  posterInputRef,
  onDragOver,
  onDragLeave,
  onDrop,
  onFileChange,
  onClearFile,
  onCustomPosterChange,
  onScrubCover,
  onCancelUpload,
}: UploadDropzoneProps) {
  const durationSeconds = parseInt(duration, 10) || 0;
  return (
    <div>
      <label className="mb-1.5 block text-sm font-medium text-white/80">Video File</label>
      {!selectedFile ? (
        <div
          onClick={() => fileInputRef.current?.click()}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-4 py-8 text-center transition-colors ${
            isDragging
              ? 'border-accent bg-accent/10'
              : 'border-white/20 bg-surface-raised hover:border-accent hover:bg-white/[0.02]'
          }`}
        >
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-accent/15 text-accent">
            <Upload className="h-6 w-6" />
          </div>
          <p className="text-sm font-medium text-white">
            {isDragging ? 'Drop video file here' : 'Tap to select or drag video file'}
          </p>
          <p className="mt-1 text-xs text-white/40">MP4, WebM, MOV (max 100MB, 10 minutes)</p>
          <input
            ref={fileInputRef}
            type="file"
            accept="video/mp4,video/webm,video/quicktime,.mov"
            onChange={onFileChange}
            className="hidden"
          />
        </div>
      ) : (
        <div className="relative overflow-hidden rounded-xl border border-white/10 bg-surface-raised p-3">
          <div className="flex items-center gap-3">
            {previewThumbnail ? (
              <div className="relative h-16 w-12 flex-shrink-0 overflow-hidden rounded-lg bg-black">
                <img
                  src={previewThumbnail}
                  alt="Video preview"
                  className="h-full w-full object-cover"
                />
              </div>
            ) : (
              <div className="flex h-16 w-12 flex-shrink-0 items-center justify-center rounded-lg bg-white/10">
                <Film className="h-6 w-6 text-white/40" />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-white">{selectedFile.name}</p>
              <p className="text-xs text-white/50">
                {(selectedFile.size / (1024 * 1024)).toFixed(1)} MB
                {duration ? ` • ${duration}s` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={onClearFile}
              disabled={submitting}
              className="flex h-8 w-8 items-center justify-center rounded-full text-white/50 hover:bg-white/10 hover:text-white disabled:opacity-30"
              aria-label="Remove selected file"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Cover frame scrubber */}
          {durationSeconds > 1 && onScrubCover && (
            <div className="mt-3 border-t border-white/10 pt-2.5">
              <div className="mb-1 flex items-center justify-between text-[11px] text-white/55">
                <label htmlFor="cover-frame-scrubber">Pick cover frame</label>
                <span className="tabular-nums text-white/75">{Math.min(coverTimestamp, durationSeconds)}s / {durationSeconds}s</span>
              </div>
              <input
                id="cover-frame-scrubber"
                type="range"
                min={0}
                max={Math.max(1, durationSeconds - 1)}
                step={1}
                disabled={submitting}
                value={Math.min(coverTimestamp, Math.max(1, durationSeconds - 1))}
                onChange={(e) => onScrubCover(Number(e.target.value))}
                className="w-full accent-accent"
              />
            </div>
          )}

          {/* Custom poster image option */}
          <div className="mt-3 flex items-center justify-between border-t border-white/10 pt-2.5">
            <div className="flex items-center gap-1.5 text-xs text-white/60">
              <ImageIcon className="h-3.5 w-3.5 text-white/40" />
              <span>{thumbnailBlob ? 'Custom cover ready' : 'Auto-extracted cover'}</span>
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={() => posterInputRef.current?.click()}
              className="text-xs font-medium text-accent hover:underline disabled:opacity-40"
            >
              {thumbnailBlob ? 'Change cover' : 'Upload custom poster'}
            </button>
            <input
              ref={posterInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={onCustomPosterChange}
              className="hidden"
            />
          </div>

          {/* Visual Progress Bar with Byte Counts and Cancellation */}
          {uploadProgress && (
            <div
              className="mt-3 rounded-lg bg-white/5 p-2.5"
              role="progressbar"
              aria-valuenow={uploadProgress.percentage}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Upload progress"
            >
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="font-medium text-white/90">{statusMessage || 'Uploading video...'}</span>
                <span className="font-bold text-accent">{uploadProgress.percentage}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full bg-accent transition-all duration-150"
                  style={{ width: `${uploadProgress.percentage}%` }}
                />
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[10px] text-white/50">
                <span>
                  {(uploadProgress.loadedBytes / (1024 * 1024)).toFixed(1)} MB of {(uploadProgress.totalBytes / (1024 * 1024)).toFixed(1)} MB
                </span>
                {submitting && (
                  <button
                    type="button"
                    onClick={onCancelUpload}
                    className="font-medium text-error hover:underline"
                  >
                    Cancel Upload
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
