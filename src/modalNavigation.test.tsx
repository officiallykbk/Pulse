import { StrictMode, useRef, useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useModalNavigation } from '@/hooks/useModalNavigation';
import { useNavigation } from '@/hooks/useNavigation';
import { modalNavigation } from '@/lib/modalNavigation';

function Dialog({ open, name, onDismiss, children }: { open: boolean; name: string; onDismiss: () => void; children?: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useModalNavigation(open, onDismiss, ref);
  return open ? <div role="dialog" aria-label={name} ref={ref}>
    <button onClick={close}>Close {name}</button>{children}
  </div> : null;
}

function Journey() {
  const navigation = useNavigation();
  const [comments, setComments] = useState(false);
  const [auth, setAuth] = useState(false);
  return <>
    <h1>{navigation.current.view}</h1>
    <button onClick={() => navigation.push({ view: 'search' })}>Explore</button>
    <button onClick={navigation.back}>Screen Back</button>
    <button onClick={() => setComments(true)}>Comments</button>
    <Dialog name="comments" open={comments} onDismiss={() => setComments(false)}>
      <button onClick={() => setAuth(true)}>Sign in</button>
    </Dialog>
    <Dialog name="auth" open={auth} onDismiss={() => setAuth(false)} />
  </>;
}

describe('overlay navigation', () => {
  beforeEach(() => { window.history.replaceState(null, '', '/'); });

  it('closes only the top overlay on browser Back and Escape, restores focus, then returns a screen', async () => {
    render(<StrictMode><Journey /></StrictMode>);
    fireEvent.click(screen.getByText('Explore'));
    screen.getByText('Comments').focus();
    fireEvent.click(screen.getByText('Comments'));
    screen.getByText('Sign in').focus();
    fireEvent.click(screen.getByText('Sign in'));
    await waitFor(() => expect(screen.getByText('Close auth')).toHaveFocus());
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'auth' })).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: 'comments' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'search' })).toBeVisible();
    await waitFor(() => expect(screen.getByText('Sign in')).toHaveFocus());
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.getByText('Comments')).toHaveFocus());
    fireEvent.click(screen.getByText('Screen Back'));
    expect(await screen.findByRole('heading', { name: 'home' })).toBeVisible();
  });

  it('removes an explicitly dismissed overlay from the path without consuming another screen Back', async () => {
    render(<StrictMode><Journey /></StrictMode>);
    fireEvent.click(screen.getByText('Explore'));
    fireEvent.click(screen.getByText('Comments'));
    fireEvent.click(screen.getByText('Close comments'));
    await waitFor(() => expect(window.history.state.pulseModals).toEqual([]));
    act(() => window.history.back());
    expect(await screen.findByRole('heading', { name: 'home' })).toBeVisible();
  });

  it('does not reopen a dismissed form on Forward', async () => {
    render(<Journey />);
    fireEvent.click(screen.getByText('Comments'));
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const forward = new Promise<void>((resolve) => window.addEventListener('popstate', () => resolve(), { once: true }));
    await act(async () => { window.history.forward(); await forward; });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(window.history.state.pulseModals).toEqual([]);
  });

  it('pauses playback and resumes only media that was playing on the active slide', async () => {
    render(<><div data-active="true"><video data-testid="playing" /><video data-testid="paused" /></div><Journey /></>);
    const playing = screen.getByTestId('playing');
    const paused = screen.getByTestId('paused');
    Object.defineProperty(playing, 'paused', { value: false });
    const play = vi.spyOn(playing as HTMLVideoElement, 'play');
    const pause = vi.spyOn(playing as HTMLVideoElement, 'pause');
    const pausedPlay = vi.spyOn(paused as HTMLVideoElement, 'play');
    fireEvent.click(screen.getByText('Comments'));
    expect(pause).toHaveBeenCalled();
    fireEvent.click(screen.getByText('Close comments'));
    await waitFor(() => expect(play).toHaveBeenCalledOnce());
    expect(pausedPlay).not.toHaveBeenCalled();
  });

  it('retains playback intent when one dialog immediately replaces another', async () => {
    render(<div data-active="true"><video data-testid="player" /></div>);
    const player = screen.getByTestId('player') as HTMLVideoElement;
    let paused = false;
    Object.defineProperty(player, 'paused', { get: () => paused });
    vi.spyOn(player, 'pause').mockImplementation(() => { paused = true; });
    const play = vi.spyOn(player, 'play').mockImplementation(async () => { paused = false; });
    const first = modalNavigation.register(() => {}, () => null);
    let second!: ReturnType<typeof modalNavigation.register>;
    await act(async () => {
      await first.close();
      second = modalNavigation.register(() => {}, () => null);
    });
    expect(play).not.toHaveBeenCalled();
    await act(async () => { await second.close(); });
    await waitFor(() => expect(play).toHaveBeenCalledOnce());
  });
});
