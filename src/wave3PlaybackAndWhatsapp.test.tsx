import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { VideoPlayer } from '@/components/VideoPlayer';
import { VideoOptionsSheet } from '@/components/VideoOptionsSheet';
import { getDownloadableMp4Url, shareToWhatsApp } from '@/services/whatsappShare';
import { buildShareWatermarkFilter, sanitizeWatermarkHandle } from '../worker/src/transcoder';
import type { Video } from '@/types';

const publicVideo: Video = {
  id: 'vid-public-1',
  title: 'Accra Afrobeats',
  description: 'Live session',
  video_url: 'https://cdn.pulse.video/transcoded/vid-public-1/master.m3u8',
  share_mp4_url: 'https://cdn.pulse.video/share/vid-public-1.mp4',
  captions_url: 'https://cdn.pulse.video/captions/vid-public-1.vtt',
  thumbnail_url: null,
  duration_seconds: 30,
  uploader_id: 'creator-1',
  uploader: { id: 'creator-1', display_name: 'Kofi', avatar_url: null },
  is_active: true,
  visibility: 'public',
  view_count: 100,
  like_count: 20,
  comment_count: 3,
  share_count: 2,
  created_at: '2026-12-07T00:00:00Z',
};

const privateVideo: Video = {
  ...publicVideo,
  id: 'vid-private-1',
  visibility: 'private',
};

describe('Wave 3: Playback UX, Captions & WhatsApp Virality Engine', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('SQL Migration 20261207000003', () => {
    const sql = readFileSync(
      resolve(
        process.cwd(),
        'supabase/migrations/20261207000003_wave3_share_mp4_and_captions.sql'
      ),
      'utf8'
    );

    it('adds share_mp4_url, captions_url, and private-video share_mp4_url nullification trigger', () => {
      expect(sql).toContain('ADD COLUMN IF NOT EXISTS share_mp4_url text');
      expect(sql).toContain('ADD COLUMN IF NOT EXISTS captions_url text');
      expect(sql).toContain('CREATE TRIGGER trg_guard_private_share_mp4');
      expect(sql).toContain("IF NEW.visibility = 'private' THEN");
      expect(sql).toContain('NEW.share_mp4_url := NULL');
    });
  });

  describe('VideoPlayer: Scrubbing, 2x Speed Indicator & Native WebVTT Captions', () => {
    it('renders native WebVTT <track kind="captions"> when captionsUrl is provided', () => {
      const { container } = render(
        <VideoPlayer
          videoId="vid-1"
          videoUrl="https://cdn.pulse.video/v1.mp4"
          captionsUrl="https://cdn.pulse.video/v1.vtt"
          slotState="active"
        />
      );

      const track = container.querySelector('track[kind="captions"]');
      expect(track).not.toBeNull();
      expect(track?.getAttribute('src')).toBe('https://cdn.pulse.video/v1.vtt');
    });

    it('stops click propagation on the scrubbable progress bar and shows 2x indicator when playbackRate > 1', () => {
      const parentClick = vi.fn();
      const { rerender } = render(
        <div onClick={parentClick}>
          <VideoPlayer
            videoId="vid-1"
            videoUrl="https://cdn.pulse.video/v1.mp4"
            playbackRate={2}
            slotState="active"
          />
        </div>
      );

      expect(screen.getByTestId('speed-indicator')).toHaveTextContent('2x');

      const scrubBar = screen.getByTestId('video-progress');
      fireEvent.pointerDown(scrubBar, { clientX: 50 });
      fireEvent.click(scrubBar);
      expect(parentClick).not.toHaveBeenCalled();

      // Leaving active slot hides 2x indicator and resets playbackRate
      rerender(
        <div onClick={parentClick}>
          <VideoPlayer
            videoId="vid-1"
            videoUrl="https://cdn.pulse.video/v1.mp4"
            playbackRate={2}
            slotState="paused"
          />
        </div>
      );
      expect(screen.queryByTestId('speed-indicator')).not.toBeInTheDocument();
    });
  });

  describe('WhatsApp Share & Privacy Gate', () => {
    it('never exposes downloadable MP4 or WhatsApp share for private videos', async () => {
      expect(getDownloadableMp4Url(privateVideo)).toBeNull();
      await expect(shareToWhatsApp(privateVideo, 'https://pulse.video/watch/vid-private-1')).rejects.toThrow(
        /Private videos cannot be shared/i
      );

      render(
        <VideoOptionsSheet
          video={privateVideo}
          open={true}
          saved={false}
          saving={false}
          shareCount={0}
          shareUrl="https://pulse.video/watch/vid-private-1"
          onClose={vi.fn()}
          onSave={vi.fn()}
          onShare={vi.fn()}
        />
      );

      expect(screen.queryByRole('button', { name: /Share to WhatsApp/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Save to device/i })).not.toBeInTheDocument();
    });

    it('shows Share to WhatsApp and Save to device for public videos and falls back to wa.me link', async () => {
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
      expect(getDownloadableMp4Url(publicVideo)).toBe('https://cdn.pulse.video/share/vid-public-1.mp4');

      const mode = await shareToWhatsApp(publicVideo, 'https://pulse.video/watch/vid-public-1');
      expect(mode).toBe('link');
      expect(openSpy).toHaveBeenCalledWith(
        expect.stringContaining('https://wa.me/?text='),
        '_blank',
        'noopener,noreferrer'
      );

      render(
        <VideoOptionsSheet
          video={publicVideo}
          open={true}
          saved={false}
          saving={false}
          shareCount={2}
          shareUrl="https://pulse.video/watch/vid-public-1"
          onClose={vi.fn()}
          onSave={vi.fn()}
          onShare={vi.fn()}
        />
      );

      expect(screen.getByRole('button', { name: /Share to WhatsApp/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Save to device/i })).toBeInTheDocument();
    });
  });

  describe('Worker Watermark Filter Sanitization', () => {
    it('sanitizes creator handles to prevent FFmpeg drawtext filter injection', () => {
      expect(sanitizeWatermarkHandle("Kofi';rm -rf /")).toBe('pulse.video/@Kofirm-rf');
      expect(sanitizeWatermarkHandle(null)).toBe('pulse.video');
      const filter = buildShareWatermarkFilter(true, 'ama_gh');
      expect(filter).toContain('scale=360:640');
      expect(filter).toContain("drawtext=text='pulse.video/@ama_gh'");
    });
  });
});
