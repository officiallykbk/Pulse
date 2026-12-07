import { Bookmark, Download, EyeOff, Flag, Link, MessageCircle, Send, SlidersHorizontal, UserX, X } from 'lucide-react';
import type { Video } from '@/types';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import { formatShareCount } from './optionsUtils';

interface VideoOptionsCardProps {
  video: Video;
  shareCount: number;
  saved: boolean;
  saving: boolean;
  isOwner?: boolean;
  onManageVideo?: () => void;
  onShare: () => void;
  onCopyLink: () => void;
  onSave: () => void;
  onShareWhatsApp?: () => void;
  onDownloadVideo?: () => void;
  onNotInterested?: () => void;
  onBlockCreator?: () => void;
  onOpenReport: () => void;
  onClose: () => void;
}

export function VideoOptionsCard({
  video,
  shareCount,
  saved,
  saving,
  isOwner,
  onManageVideo,
  onShare,
  onCopyLink,
  onSave,
  onShareWhatsApp,
  onDownloadVideo,
  onNotInterested,
  onBlockCreator,
  onOpenReport,
  onClose,
}: VideoOptionsCardProps) {
  const creatorLabel = video.uploader?.display_name?.trim() || 'creator';
  return (
    <>
      <div className="mb-4 flex items-center gap-3 rounded-xl bg-surface-elevated p-3">
        <div className="h-14 w-14 flex-shrink-0 overflow-hidden rounded-lg bg-black">
          {video.thumbnail_url ? (
            <img src={resolveMediaUrl(video.thumbnail_url)} alt={video.title} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-lg font-black text-white/25">P</div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-2 text-sm font-semibold text-white">{video.title}</h3>
          {video.description && (
            <p className="mt-1 line-clamp-1 text-xs text-white/45">{video.description}</p>
          )}
        </div>
      </div>

      <div className="space-y-1">
        <div className="mb-3 grid grid-cols-2 gap-2">
          <button
            onClick={onShare}
            className="flex min-h-[82px] flex-col items-start justify-between rounded-xl border border-white/10 bg-white p-3 text-left text-black transition active:scale-[0.98]"
          >
            <Send className="h-6 w-6 fill-black" />
            <span className="text-sm font-semibold">Share · {formatShareCount(shareCount)}</span>
          </button>

          <button
            onClick={onCopyLink}
            aria-label="Copy video link"
            className="flex min-h-[82px] flex-col items-start justify-between rounded-xl border border-white/10 bg-surface-elevated p-3 text-left text-white transition active:scale-[0.98]"
          >
            <Link className="h-6 w-6" />
            <span className="text-sm font-semibold">Copy link</span>
          </button>
        </div>

        {isOwner && onManageVideo && (
          <button
            type="button"
            onClick={onManageVideo}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-3 transition-colors active:bg-surface-elevated text-accent"
          >
            <SlidersHorizontal className="h-5 w-5 text-accent" />
            <span className="text-sm font-semibold text-accent">Manage video (Hide, Edit, Delete)</span>
          </button>
        )}

        <button
          onClick={onSave}
          disabled={saving}
          aria-label={saved ? 'Remove from Saved' : 'Save video'}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-3 transition-colors active:bg-surface-elevated"
        >
          <Bookmark className={`h-5 w-5 text-white/70 ${saved ? 'fill-white' : ''}`} />
          <span className="text-sm text-white">{saved ? 'Remove from Saved' : 'Save video'}</span>
        </button>

        {onShareWhatsApp && (
          <button
            type="button"
            onClick={onShareWhatsApp}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-3 transition-colors active:bg-surface-elevated"
          >
            <MessageCircle className="h-5 w-5 text-white/70" />
            <span className="text-sm text-white">Share to WhatsApp</span>
          </button>
        )}

        {onDownloadVideo && (
          <button
            type="button"
            onClick={onDownloadVideo}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-3 transition-colors active:bg-surface-elevated"
          >
            <Download className="h-5 w-5 text-white/70" />
            <span className="text-sm text-white">Save to device</span>
          </button>
        )}

        {!isOwner && onNotInterested && (
          <button
            type="button"
            onClick={onNotInterested}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-3 transition-colors active:bg-surface-elevated"
          >
            <EyeOff className="h-5 w-5 text-white/70" />
            <span className="text-sm text-white">Not interested</span>
          </button>
        )}

        {!isOwner && video.uploader_id && onBlockCreator && (
          <button
            type="button"
            onClick={onBlockCreator}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-3 transition-colors active:bg-surface-elevated"
          >
            <UserX className="h-5 w-5 text-white/70" />
            <span className="text-sm text-white">Block @{creatorLabel}</span>
          </button>
        )}

        {!isOwner && (
          <button
            onClick={onOpenReport}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-3 transition-colors active:bg-surface-elevated"
          >
            <Flag className="h-5 w-5 text-white/70" />
            <span className="text-sm text-white">Report video</span>
          </button>
        )}

        <button
          onClick={onClose}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-3 transition-colors active:bg-surface-elevated"
        >
          <X className="h-5 w-5 text-white/70" />
          <span className="text-sm text-white/60">Close</span>
        </button>
      </div>
    </>
  );
}
