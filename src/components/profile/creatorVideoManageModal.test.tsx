import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { CreatorVideoManageModal } from './CreatorVideoManageModal';
import * as creatorVideoService from '@/services/creatorVideoService';
import type { Video } from '@/types';

const mockVideo: Video = {
  id: 'video-123',
  title: 'Accra Highlife Jam #accra',
  description: 'Original sounds',
  video_url: 'https://example.com/video.mp4',
  thumbnail_url: 'https://example.com/thumb.jpg',
  duration_seconds: 45,
  uploader_id: 'user-1',
  is_active: true,
  visibility: 'age_restricted',
  status: 'published',
  view_count: 120,
  like_count: 34,
  comment_count: 5,
  share_count: 2,
  created_at: '2026-11-20T12:00:00Z',
};

describe('CreatorVideoManageModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders modal when open with video summary and menu actions', () => {
    render(
      <CreatorVideoManageModal
        video={mockVideo}
        open={true}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: 'Manage Video' })).toBeInTheDocument();
    expect(screen.getByText('Accra Highlife Jam #accra')).toBeInTheDocument();
    expect(screen.getByText('18+ Restricted')).toBeInTheDocument();
    expect(screen.getByText(/120 views · 34 likes/)).toBeInTheDocument();

    expect(screen.getByRole('button', { name: 'Public' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '18+ Only' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Private' })).toBeInTheDocument();
    expect(screen.getByText('Hide from Public')).toBeInTheDocument();
    expect(screen.getByText('Edit Title & Caption')).toBeInTheDocument();
    expect(screen.getByText('Delete Video')).toBeInTheDocument();
  });

  it('does not render when closed or video is null', () => {
    const { rerender } = render(
      <CreatorVideoManageModal
        video={mockVideo}
        open={false}
        onClose={vi.fn()}
      />
    );
    expect(screen.queryByRole('heading', { name: 'Manage Video' })).not.toBeInTheDocument();

    rerender(
      <CreatorVideoManageModal
        video={null}
        open={true}
        onClose={vi.fn()}
      />
    );
    expect(screen.queryByRole('heading', { name: 'Manage Video' })).not.toBeInTheDocument();
  });

  it('hides a public video when Hide from Public is clicked', async () => {
    const setVisibilitySpy = vi.spyOn(creatorVideoService, 'setVideoVisibility').mockResolvedValue(undefined);
    const onUpdated = vi.fn();
    const onClose = vi.fn();

    render(
      <CreatorVideoManageModal
        video={mockVideo}
        open={true}
        onClose={onClose}
        onVideoUpdated={onUpdated}
      />
    );

    fireEvent.click(screen.getByText('Hide from Public'));

    await waitFor(() => {
      expect(setVisibilitySpy).toHaveBeenCalledWith('video-123', 'private');
      expect(onUpdated).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'video-123',
          visibility: 'private',
          is_active: false,
        })
      );
      expect(onClose).toHaveBeenCalled();
    });
  });

  it('unhides a private video when Make Public is clicked', async () => {
    const privateVideo: Video = {
      ...mockVideo,
      visibility: 'private',
      is_active: false,
    };
    const setVisibilitySpy = vi.spyOn(creatorVideoService, 'setVideoVisibility').mockResolvedValue(undefined);
    const onUpdated = vi.fn();

    render(
      <CreatorVideoManageModal
        video={privateVideo}
        open={true}
        onClose={vi.fn()}
        onVideoUpdated={onUpdated}
      />
    );

    expect(screen.getByText('Hidden / Private')).toBeInTheDocument();
    expect(screen.getByText('Make Public')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Make Public'));

    await waitFor(() => {
      expect(setVisibilitySpy).toHaveBeenCalledWith('video-123', 'public');
      expect(onUpdated).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'video-123',
          visibility: 'public',
          is_active: true,
        })
      );
    });
  });

  it('allows switching directly between Public and 18+ Only visibility', async () => {
    const publicVideo: Video = {
      ...mockVideo,
      visibility: 'public',
      is_active: true,
    };
    const setVisibilitySpy = vi.spyOn(creatorVideoService, 'setVideoVisibility').mockResolvedValue(undefined);
    const onUpdated = vi.fn();

    render(
      <CreatorVideoManageModal
        video={publicVideo}
        open={true}
        onClose={vi.fn()}
        onVideoUpdated={onUpdated}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '18+ Only' }));

    await waitFor(() => {
      expect(setVisibilitySpy).toHaveBeenCalledWith('video-123', 'age_restricted');
      expect(onUpdated).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'video-123',
          visibility: 'age_restricted',
          is_active: true,
        })
      );
    });
  });

  it('switches to edit mode and saves updated title and description', async () => {
    const updateSpy = vi.spyOn(creatorVideoService, 'updateVideoDetails').mockResolvedValue({
      title: 'Updated Title #trending',
      description: 'New caption',
      tags: ['trending'],
    });
    const onUpdated = vi.fn();
    const onClose = vi.fn();

    render(
      <CreatorVideoManageModal
        video={mockVideo}
        open={true}
        onClose={onClose}
        onVideoUpdated={onUpdated}
      />
    );

    fireEvent.click(screen.getByText('Edit Title & Caption'));

    expect(screen.getByRole('heading', { name: 'Edit Video Details' })).toBeInTheDocument();
    const titleInput = screen.getByLabelText('Title');
    const descInput = screen.getByLabelText('Caption / Description');

    fireEvent.change(titleInput, { target: { value: 'Updated Title #trending' } });
    fireEvent.change(descInput, { target: { value: 'New caption' } });

    fireEvent.click(screen.getByText('Save Changes'));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith('video-123', {
        title: 'Updated Title #trending',
        description: 'New caption',
      });
      expect(onUpdated).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Updated Title #trending',
          description: 'New caption',
          tags: ['trending'],
        })
      );
      expect(onClose).toHaveBeenCalled();
    });
  });

  it('switches to delete confirmation and deletes video permanently', async () => {
    const deleteSpy = vi.spyOn(creatorVideoService, 'deleteVideoAsCreator').mockResolvedValue(undefined);
    const onDeleted = vi.fn();
    const onClose = vi.fn();

    render(
      <CreatorVideoManageModal
        video={mockVideo}
        open={true}
        onClose={onClose}
        onVideoDeleted={onDeleted}
      />
    );

    fireEvent.click(screen.getByText('Delete Video'));

    expect(screen.getByRole('heading', { name: 'Delete Video' })).toBeInTheDocument();
    expect(screen.getByText(/This action is/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete Permanently' }));

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith(mockVideo);
      expect(onDeleted).toHaveBeenCalledWith('video-123');
      expect(onClose).toHaveBeenCalled();
    });
  });
});
