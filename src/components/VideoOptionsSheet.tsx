import { useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { Video } from '@/types';
import { toast } from 'sonner';
import { isWhatsAppShareEnabled } from '@/config/features';
import { sessionService } from '@/services/session';
import { getDownloadableMp4Url, saveVideoToDevice, shareToWhatsApp } from '@/services/whatsappShare';
import { useOptionsSheetModal } from './options/useOptionsSheetModal';
import { VideoOptionsCard } from './options/VideoOptionsCard';
import { SafetyReportDialog } from './safety/SafetyReportDialog';
import { CreatorVideoManageModal } from './profile/CreatorVideoManageModal';

interface VideoOptionsSheetProps {
  video: Video;
  open: boolean;
  saved: boolean;
  saving: boolean;
  shareCount: number;
  shareUrl: string;
  onClose: () => void;
  onSave: () => void;
  onShare: () => void;
  onNotInterested?: () => void;
  onBlockCreator?: () => void;
  onVideoUpdated?: (updated: Video) => void;
  onVideoDeleted?: (videoId: string) => void;
}

export function VideoOptionsSheet({
  video,
  open,
  saved,
  saving,
  shareCount,
  shareUrl,
  onClose,
  onSave,
  onShare,
  onNotInterested,
  onBlockCreator,
  onVideoUpdated,
  onVideoDeleted,
}: VideoOptionsSheetProps) {
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const [manageModalOpen, setManageModalOpen] = useState(false);
  const { dialogRef, closeButtonRef, close } = useOptionsSheetModal({ open, onClose: () => {
    setReportDialogOpen(false);
    setManageModalOpen(false);
    onClose();
  } });

  if (!open || typeof document === 'undefined') return null;

  const currentUserId = sessionService.getSnapshot().user?.id;
  const isOwner = Boolean(currentUserId && video.uploader_id && currentUserId === video.uploader_id);

  const handleClose = () => {
    setReportDialogOpen(false);
    setManageModalOpen(false);
    return close();
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast.success('Video link copied');
      handleClose();
    } catch {
      toast.error('Could not copy the video link');
    }
  };

  const whatsappEnabled = isWhatsAppShareEnabled() && video.visibility !== 'private';
  const canDownload = whatsappEnabled && Boolean(getDownloadableMp4Url(video));

  const handleShareWhatsApp = async () => {
    try {
      await shareToWhatsApp(video, shareUrl);
      handleClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not share to WhatsApp');
    }
  };

  const handleDownloadVideo = () => {
    const ok = saveVideoToDevice(video);
    if (ok) {
      toast.success('Downloading video…');
      handleClose();
    } else {
      toast.error('Download unavailable for this video');
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center"
      role="presentation"
    >
      <button type="button" aria-label="Close share sheet" onClick={handleClose} className="absolute inset-0 bg-black/70 backdrop-blur-sm" />

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-sheet-title"
        className="relative max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-surface-raised px-4 pt-3"
        style={{
          animation: 'slideUp 0.25s ease-out',
          paddingBottom: 'max(2rem, env(safe-area-inset-bottom, 0px))',
        }}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />

        <button
          ref={closeButtonRef}
          onClick={handleClose}
          aria-label="Close share sheet"
          className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-white/10"
        >
          <X className="h-4 w-4 text-white/60" />
        </button>

        <div className="mb-4 pr-10">
          <h2 id="share-sheet-title" className="text-base font-bold text-white">Share this video</h2>
          <p className="mt-0.5 text-xs text-white/45">Send it on or copy a public link.</p>
        </div>

        <VideoOptionsCard
          video={video}
          shareCount={shareCount}
          saved={saved}
          saving={saving}
          isOwner={isOwner}
          onManageVideo={() => setManageModalOpen(true)}
          onShare={() => {
            onShare();
            handleClose();
          }}
          onCopyLink={() => void handleCopyLink()}
          onSave={() => {
            void handleClose().then(onSave);
          }}
          onShareWhatsApp={whatsappEnabled ? () => void handleShareWhatsApp() : undefined}
          onDownloadVideo={canDownload ? handleDownloadVideo : undefined}
          onNotInterested={onNotInterested ? () => {
            void handleClose().then(onNotInterested);
          } : undefined}
          onBlockCreator={onBlockCreator ? () => {
            void handleClose().then(onBlockCreator);
          } : undefined}
          onOpenReport={() => setReportDialogOpen(true)}
          onClose={handleClose}
        />
      </div>

      <SafetyReportDialog
        open={reportDialogOpen}
        target={{ type: 'video', id: video.id, ownerId: video.uploader_id }}
        source="video_options"
        title="this video"
        onClose={() => setReportDialogOpen(false)}
      />

      <CreatorVideoManageModal
        video={video}
        open={manageModalOpen}
        onClose={() => setManageModalOpen(false)}
        onVideoUpdated={(updated) => {
          setManageModalOpen(false);
          onVideoUpdated?.(updated);
          handleClose();
        }}
        onVideoDeleted={(videoId) => {
          setManageModalOpen(false);
          onVideoDeleted?.(videoId);
          handleClose();
        }}
      />
    </div>,
    document.body
  );
}
