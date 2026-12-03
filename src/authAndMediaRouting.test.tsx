import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import { matchPagesRoute } from '../vite-pages-routes';
import { VideoCard } from '@/components/VideoCard';
import { AuthScreen } from '@/components/AuthScreen';
import { makeVideo } from '@/test/helpers';
import { supabase, publicSupabase, accountSupabase } from '@/services/supabase';
import { onRequestPost as signInHandler } from '../functions/api/auth/sign-in';
import { onRequestPost as signUpHandler } from '../functions/api/auth/sign-up';

describe('Auth, Media Cross-Origin & Local Pages Functions Routing Fixes', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('resolveMediaUrl()', () => {
    it('rewrites cross-origin .pages.dev /media/* URLs to same-origin /media/* paths', () => {
      expect(
        resolveMediaUrl('https://pulse-ghana.pages.dev/media/videos/mock/clip-12.mp4')
      ).toBe('/media/videos/mock/clip-12.mp4');

      expect(
        resolveMediaUrl('https://preview-abc.pulse-ghana.pages.dev/media/videos/mock/poster-12.webp?v=1')
      ).toBe('/media/videos/mock/poster-12.webp?v=1');
    });

    it('preserves external CDNs, Supabase storage URLs, relative URLs, and blob URIs unchanged', () => {
      expect(resolveMediaUrl('https://cdn.example.com/video.mp4')).toBe(
        'https://cdn.example.com/video.mp4'
      );
      expect(resolveMediaUrl('/media/videos/mock/clip-01.mp4')).toBe(
        '/media/videos/mock/clip-01.mp4'
      );
      expect(resolveMediaUrl('blob:http://localhost:5173/1234')).toBe(
        'blob:http://localhost:5173/1234'
      );
      expect(resolveMediaUrl(null)).toBeNull();
    });
  });

  describe('supabase client table & RPC routing', () => {
    it('routes engagement counter RPCs (increment_view_count, increment_share_count) through accountSupabase', () => {
      const accountRpcSpy = vi
        .spyOn(accountSupabase, 'rpc')
        .mockResolvedValue({ data: null, error: null, count: null, status: 200, statusText: 'OK' } as never);
      const publicRpcSpy = vi.spyOn(publicSupabase, 'rpc');

      supabase.rpc('increment_view_count', { video_id: 'vid-1' });
      supabase.rpc('increment_share_count', { video_id: 'vid-1' });

      expect(accountRpcSpy).toHaveBeenCalledWith('increment_view_count', { video_id: 'vid-1' });
      expect(accountRpcSpy).toHaveBeenCalledWith('increment_share_count', { video_id: 'vid-1' });
      expect(publicRpcSpy).not.toHaveBeenCalled();
    });
  });

  describe('VideoCard anonymous view-count guard', () => {
    it('does not call increment_view_count for anonymous viewers (prevents 401 Unauthorized noise)', () => {
      const rpcSpy = vi
        .spyOn(supabase, 'rpc')
        .mockResolvedValue({ data: null, error: null, count: null, status: 200, statusText: 'OK' } as never);

      render(
        <VideoCard
          video={makeVideo({ id: 'v-anon-1' })}
          isActive={true}
          tier="anonymous"
          onRequireAuth={vi.fn()}
        />
      );

      expect(screen.getByText('Test video')).toBeInTheDocument();
      expect(rpcSpy).not.toHaveBeenCalledWith('increment_view_count', expect.anything());
    });

    it('calls increment_view_count when a signed-in viewer watches an active video', () => {
      const rpcSpy = vi
        .spyOn(supabase, 'rpc')
        .mockResolvedValue({ data: null, error: null, count: null, status: 200, statusText: 'OK' } as never);

      render(
        <VideoCard
          video={makeVideo({ id: 'v-signed-1' })}
          isActive={true}
          tier="free"
          onRequireAuth={vi.fn()}
        />
      );

      expect(rpcSpy).toHaveBeenCalledWith('increment_view_count', { video_id: 'v-signed-1' });
    });
  });

  describe('Vite dev Pages Functions route matcher', () => {
    it('maps static auth, age, upload, telemetry, and dynamic proxy/media routes accurately', () => {
      expect(matchPagesRoute('/api/auth/sign-up')).toEqual({
        modulePath: './functions/api/auth/sign-up.ts',
        params: {},
      });
      expect(matchPagesRoute('/api/auth/sign-in')).toEqual({
        modulePath: './functions/api/auth/sign-in.ts',
        params: {},
      });
      expect(matchPagesRoute('/api/feed')).toEqual({
        modulePath: './functions/api/feed/index.ts',
        params: {},
      });
      expect(matchPagesRoute('/api/feed/outcome')).toEqual({
        modulePath: './functions/api/feed/outcome.ts',
        params: {},
      });
      expect(matchPagesRoute('/api/telemetry/event')).toEqual({
        modulePath: './functions/api/telemetry/event.ts',
        params: {},
      });
      expect(matchPagesRoute('/api/supabase/rest/v1/likes')).toEqual({
        modulePath: './functions/api/supabase/[[path]].ts',
        params: { path: ['rest', 'v1', 'likes'] },
      });
      expect(matchPagesRoute('/media/videos/mock/clip-12.mp4')).toEqual({
        modulePath: './functions/media/[[path]].ts',
        params: { path: ['videos', 'mock', 'clip-12.mp4'] },
      });
      expect(matchPagesRoute('/api/media/stream/vid-99')).toEqual({
        modulePath: './functions/api/media/stream/[id].ts',
        params: { id: 'vid-99' },
      });
      expect(matchPagesRoute('/api/unknown/endpoint')).toBeNull();
    });
  });

  describe('Instant No-Confirmation Sign-Up & Sign-In Recovery', () => {
    it('auto-confirms unconfirmed account on sign-in when SUPABASE_SERVICE_ROLE_KEY is present', async () => {
      let tokenCallCount = 0;
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = String(input);
        if (url.includes('/auth/v1/token?grant_type=password')) {
          tokenCallCount += 1;
          if (tokenCallCount === 1) {
            return new Response(JSON.stringify({ error_description: 'Email not confirmed' }), { status: 400 });
          }
          return new Response(
            JSON.stringify({
              access_token: 'confirmed-access-token',
              refresh_token: 'confirmed-refresh-token',
              expires_in: 3600,
              user: { id: 'admin-user-1', email: 'me@admin.com' },
            }),
            { status: 200 }
          );
        }
        if (url.includes('/auth/v1/admin/users?page=1')) {
          return new Response(
            JSON.stringify({
              users: [{ id: 'admin-user-1', email: 'me@admin.com', email_confirmed_at: null }],
            }),
            { status: 200 }
          );
        }
        if (url.includes('/auth/v1/admin/users/admin-user-1') && init?.method === 'PUT') {
          return new Response(
            JSON.stringify({ id: 'admin-user-1', email: 'me@admin.com', email_confirmed_at: new Date().toISOString() }),
            { status: 200 }
          );
        }
        if (url.includes('/rest/v1/subscriptions')) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      });

      const req = new Request('http://localhost:5173/api/auth/sign-in', {
        method: 'POST',
        headers: {
          origin: 'http://localhost:5173',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email: 'me@admin.com', password: 'password123' }),
      });

      const res = await signInHandler({
        request: req,
        env: {
          SUPABASE_URL: 'https://test-project.supabase.co',
          SUPABASE_ANON_KEY: 'test-anon-key',
          SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
        },
      });

      expect(res.status).toBe(200);
      const body = (await res.json()) as { user: { id: string; email: string }; tier: string };
      expect(body.user).toEqual({ id: 'admin-user-1', email: 'me@admin.com' });
      expect(tokenCallCount).toBe(2);
    });

    it('auto-confirms and signs in immediately on sign-up even when /auth/v1/signup returns unconfirmed user or rate-limit', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('/auth/v1/signup')) {
          return new Response(
            JSON.stringify({ msg: 'For security purposes, you can only request this after 54 seconds.' }),
            { status: 429 }
          );
        }
        if (url.includes('/auth/v1/admin/users')) {
          return new Response(
            JSON.stringify({ id: 'admin-user-1', email: 'me@admin.com', email_confirmed_at: new Date().toISOString() }),
            { status: 200 }
          );
        }
        if (url.includes('/auth/v1/token?grant_type=password')) {
          return new Response(
            JSON.stringify({
              access_token: 'signup-access-token',
              refresh_token: 'signup-refresh-token',
              expires_in: 3600,
              user: { id: 'admin-user-1', email: 'me@admin.com' },
            }),
            { status: 200 }
          );
        }
        if (url.includes('/rest/v1/subscriptions')) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      });

      const req = new Request('http://localhost:5173/api/auth/sign-up', {
        method: 'POST',
        headers: {
          origin: 'http://localhost:5173',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email: 'me@admin.com', password: 'password123' }),
      });

      const res = await signUpHandler({
        request: req,
        env: {
          SUPABASE_URL: 'https://test-project.supabase.co',
          SUPABASE_ANON_KEY: 'test-anon-key',
          SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
        },
      });

      expect(res.status).toBe(200);
      const body = (await res.json()) as { user: { id: string; email: string }; csrfToken: string };
      expect(body.user).toEqual({ id: 'admin-user-1', email: 'me@admin.com' });
      expect(body.csrfToken).toBeTruthy();
    });
  });

  describe('AuthScreen toast notifications', () => {
    it('keeps sign-in open and does not continue an action while email confirmation is pending', async () => {
      const onClose = vi.fn();
      const onAuthenticated = vi.fn();
      render(<AuthScreen open onClose={onClose} onAuthenticated={onAuthenticated}
        onSignIn={vi.fn()} onSignUp={vi.fn().mockResolvedValue({ error: null, authenticated: false })} />);
      fireEvent.change(screen.getByPlaceholderText('you@example.com'), { target: { value: 'pending@example.test' } });
      fireEvent.change(screen.getByPlaceholderText('Min 6 characters'), { target: { value: 'password123' } });
      fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));
      expect(await screen.findByText('Check your email to confirm your account, then sign in to continue.')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Sign In' })).toBeVisible();
      expect(onClose).not.toHaveBeenCalled();
      expect(onAuthenticated).not.toHaveBeenCalled();
    });

    it('triggers toast.success on account creation and toast.error on auth failure', async () => {
      const successSpy = vi.spyOn(toast, 'success');
      const errorSpy = vi.spyOn(toast, 'error');
      const onClose = vi.fn();
      const onSignIn = vi.fn().mockResolvedValue({ error: null });
      const onSignUp = vi
        .fn()
        .mockResolvedValueOnce({ error: 'An account with this email already exists. Please sign in.' })
        .mockResolvedValueOnce({ error: null });

      render(<AuthScreen open={true} onClose={onClose} onSignIn={onSignIn} onSignUp={onSignUp} />);

      fireEvent.change(screen.getByPlaceholderText('you@example.com'), {
        target: { value: 'me@admin.com' },
      });
      fireEvent.change(screen.getByPlaceholderText('Min 6 characters'), {
        target: { value: 'password123' },
      });

      // First submit (sign-up fails because account exists -> shows toast.error & switches to Sign In mode)
      fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));

      await waitFor(() => {
        expect(errorSpy).toHaveBeenCalledWith('An account with this email already exists. Please sign in.');
      });
      expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();

      // Second submit (now in Sign In mode -> succeeds & shows toast.success)
      fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));

      await waitFor(() => {
        expect(successSpy).toHaveBeenCalledWith('Welcome back to Pulse');
      });
      expect(onClose).toHaveBeenCalled();
    });
  });
});
