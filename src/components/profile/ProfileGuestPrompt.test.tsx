import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ProfileGuestPrompt } from './ProfileGuestPrompt';
import { makeVideo } from '@/test/helpers';

describe('guest profile navigation', () => {
  it('opens local saved videos and history without requiring sign-in, and exposes Settings', () => {
    const saved = makeVideo({ title: 'Saved clip' });
    const watched = makeVideo({ title: 'Watched clip' });
    const onPlayVideo = vi.fn();
    const onSignIn = vi.fn();
    const onOpenSettings = vi.fn();
    render(<ProfileGuestPrompt savedVideos={[saved]} history={[{ video: watched, positionSeconds: 12, completed: false, updatedAt: new Date().toISOString() }]}
      loading={false} onPlayVideo={onPlayVideo} onSignIn={onSignIn} onOpenSettings={onOpenSettings} />);

    fireEvent.click(screen.getByRole('button', { name: 'Watch' }));
    expect(onPlayVideo).toHaveBeenLastCalledWith(saved, [saved]);
    fireEvent.click(screen.getByRole('tab', { name: 'History (1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Resume 0:12' }));
    expect(onPlayVideo).toHaveBeenLastCalledWith(watched, [watched]);
    expect(onSignIn).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(onOpenSettings).toHaveBeenCalledOnce();
  });
});
