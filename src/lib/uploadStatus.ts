import type { Video } from '@/types';

export function uploadStatus(video: Video): string {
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
