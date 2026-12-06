import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  setVideoVisibility,
  updateVideoDetails,
  deleteVideoAsCreator,
  extractStoragePath,
} from './creatorVideoService';

const { updateMock, deleteMock, eqUpdateMock, eqDeleteMock, removeStorageMock } = vi.hoisted(() => {
  const eqUpdate = vi.fn().mockResolvedValue({ error: null });
  const eqDelete = vi.fn().mockResolvedValue({ error: null });
  const update = vi.fn().mockReturnValue({ eq: eqUpdate });
  const del = vi.fn().mockReturnValue({ eq: eqDelete });
  const removeStorage = vi.fn().mockResolvedValue({ data: [], error: null });

  return {
    updateMock: update,
    deleteMock: del,
    eqUpdateMock: eqUpdate,
    eqDeleteMock: eqDelete,
    removeStorageMock: removeStorage,
  };
});

vi.mock('@/services/supabase', () => {
  return {
    supabase: {
      from: vi.fn((table: string) => {
        if (table === 'videos') {
          return {
            update: updateMock,
            delete: deleteMock,
          };
        }
        return {};
      }),
      storage: {
        from: vi.fn(() => ({
          remove: removeStorageMock,
        })),
      },
    },
  };
});

describe('creatorVideoService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    eqUpdateMock.mockResolvedValue({ error: null });
    eqDeleteMock.mockResolvedValue({ error: null });
    updateMock.mockReturnValue({ eq: eqUpdateMock });
    deleteMock.mockReturnValue({ eq: eqDeleteMock });
    removeStorageMock.mockResolvedValue({ data: [], error: null });
  });

  describe('extractStoragePath', () => {
    it('returns null for null, undefined, or empty inputs', () => {
      expect(extractStoragePath(null)).toBeNull();
      expect(extractStoragePath(undefined)).toBeNull();
      expect(extractStoragePath('')).toBeNull();
      expect(extractStoragePath('   ')).toBeNull();
    });

    it('extracts relative path as-is without leading slashes', () => {
      expect(extractStoragePath('/raw/test_video.mp4')).toBe('raw/test_video.mp4');
      expect(extractStoragePath('posters/thumb.jpg')).toBe('posters/thumb.jpg');
    });

    it('extracts path from full Supabase storage public URL', () => {
      const url = 'https://example.supabase.co/storage/v1/object/public/videos/transcoded/123/master.m3u8';
      expect(extractStoragePath(url)).toBe('transcoded/123/master.m3u8');
    });

    it('extracts path from signed Supabase URL ignoring query params', () => {
      const url = 'https://example.supabase.co/storage/v1/object/sign/videos/raw/file.mp4?token=abc';
      expect(extractStoragePath(url)).toBe('raw/file.mp4');
    });
  });

  describe('setVideoVisibility', () => {
    it('hides video from public view by setting visibility=private and is_active=false', async () => {
      await setVideoVisibility('v-123', 'private');

      expect(updateMock).toHaveBeenCalledWith({
        visibility: 'private',
        is_active: false,
      });
      expect(eqUpdateMock).toHaveBeenCalledWith('id', 'v-123');
    });

    it('restores video to public view by setting visibility=public and is_active=true', async () => {
      await setVideoVisibility('v-123', 'public');

      expect(updateMock).toHaveBeenCalledWith({
        visibility: 'public',
        is_active: true,
      });
      expect(eqUpdateMock).toHaveBeenCalledWith('id', 'v-123');
    });

    it('restores video to 18+ view by setting visibility=age_restricted and is_active=true', async () => {
      await setVideoVisibility('v-123', 'age_restricted');

      expect(updateMock).toHaveBeenCalledWith({
        visibility: 'age_restricted',
        is_active: true,
      });
      expect(eqUpdateMock).toHaveBeenCalledWith('id', 'v-123');
    });

    it('throws error when database update fails', async () => {
      eqUpdateMock.mockResolvedValueOnce({ error: { message: 'RLS violation' } });

      await expect(setVideoVisibility('v-123', 'private')).rejects.toThrow(
        'Failed to update video visibility: RLS violation'
      );
    });
  });

  describe('updateVideoDetails', () => {
    it('updates title, description, and parses hashtags automatically', async () => {
      const res = await updateVideoDetails('v-123', {
        title: 'New Highlife Vibes #ghana #music',
        description: 'Check this out #trending!',
      });

      expect(res.title).toBe('New Highlife Vibes #ghana #music');
      expect(res.description).toBe('Check this out #trending!');
      expect(res.tags).toEqual(['ghana', 'music', 'trending']);

      expect(updateMock).toHaveBeenCalledWith({
        title: 'New Highlife Vibes #ghana #music',
        description: 'Check this out #trending!',
        tags: ['ghana', 'music', 'trending'],
      });
      expect(eqUpdateMock).toHaveBeenCalledWith('id', 'v-123');
    });

    it('rejects empty title', async () => {
      await expect(
        updateVideoDetails('v-123', { title: '   ', description: 'valid' })
      ).rejects.toThrow('Title cannot be empty');
    });
  });

  describe('deleteVideoAsCreator', () => {
    it('deletes video from database and cleans up storage files', async () => {
      await deleteVideoAsCreator({
        id: 'v-123',
        video_url: 'https://example.supabase.co/storage/v1/object/public/videos/raw/sample.mp4',
        thumbnail_url: 'posters/thumb.jpg',
      });

      expect(deleteMock).toHaveBeenCalled();
      expect(eqDeleteMock).toHaveBeenCalledWith('id', 'v-123');
      expect(removeStorageMock).toHaveBeenCalledWith(['raw/sample.mp4', 'posters/thumb.jpg']);
    });

    it('throws error if database delete fails', async () => {
      eqDeleteMock.mockResolvedValueOnce({ error: { message: 'Database failure' } });

      await expect(
        deleteVideoAsCreator({ id: 'v-123' })
      ).rejects.toThrow('Failed to delete video: Database failure');
    });
  });
});
