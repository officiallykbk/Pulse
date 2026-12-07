import type { Video } from '@/types';

export function uploadStatus(video: Video): string {
  if (
    video.publish_at &&
    new Date(video.publish_at).getTime() > Date.now() &&
    video.status === 'pending_review' &&
    !video.rejection_reason
  ) {
    const formatted = new Date(video.publish_at).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    return `Scheduled · ${formatted}`;
  }

  switch (video.status) {
    case 'uploading': return 'Uploading';
    case 'uploaded': return 'Queued for processing';
    case 'processing': return 'Processing';
    case 'pending_review': return 'Awaiting review';
    case 'failed': return 'Processing failed';
    case 'rejected': return 'Not approved';
    default:
      if (video.visibility === 'private') return 'Private';
      if (!video.is_active) return 'Not published';
      return video.visibility === 'age_restricted' ? 'Published · 18+' : 'Published';
  }
}
