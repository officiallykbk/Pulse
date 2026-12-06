import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, renderHook, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SECURITY_HEADERS } from '../functions/_lib/http';
import { onRequestPost as signUploadHandler } from '../functions/api/uploads/sign';
import { onRequest as mediaProxyHandler } from '../functions/media/[[path]]';
import { onRequestPost as deleteAccountHandler } from '../functions/api/auth/delete-account';
import { matchPagesRoute } from '../vite-pages-routes';
import { usePaymentReturn } from '@/hooks/usePaymentReturn';
import { AboutSection } from '@/components/settings/AboutSection';
import * as paymentsModule from '@/services/payments';
import { sessionService } from '@/services/session';

function stripSqlComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\/|--.*$/gm, '');
}

describe('Open-Season Auto-Publish & Launch Bug Fixes', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('SQL Migration 20261206000001: removes pre-publish reviewed_at gate, locks profile roles, allows .mov, and isolates restricted storage', () => {
    const sql = stripSqlComments(
      readFileSync(
        resolve(
          process.cwd(),
          'supabase/migrations/20261206000001_open_season_auto_publish_and_security_gates.sql'
        ),
        'utf-8'
      )
    );

    // 1. Protects profiles.role and ban flags against self-promotion
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.enforce_profile_privileged_fields()');
    expect(sql).toContain('CREATE TRIGGER trg_enforce_profile_privileged_fields');
    expect(sql).toContain('NEW.role := OLD.role');
    expect(sql).toContain('NEW.is_banned := OLD.is_banned');

    // 2. Allows creators to publish immediately while keeping reviewed_at null for async verification
    expect(sql).toContain("NEW.is_active := (NEW.visibility <> 'private' AND NEW.status = 'published')");
    expect(sql).toContain('NEW.reviewed_at := NULL');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS idx_videos_unreviewed_live');
    expect(sql).toContain("WHERE status = 'published' AND reviewed_at IS NULL");

    // 3. Removes reviewed_at IS NOT NULL requirement from get_feed, search, and RLS
    expect(sql).not.toContain('reviewed_at IS NOT NULL');

    // 4. Adds video/quicktime (.mov) and locks down storage.objects
    expect(sql).toContain("'video/quicktime'");
    expect(sql).toContain("AND name NOT LIKE 'restricted/%'");
    expect(sql).toContain('DROP POLICY IF EXISTS "allow_delete_videos" ON storage.objects');
  });

  it('allows signing iPhone .mov (video/quicktime) uploads on /api/uploads/sign', async () => {
    const csrf = 'csrf-mov-123';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/auth/v1/user')) {
        return new Response(JSON.stringify({ id: 'creator-1', email: 'c@pulse.video' }), { status: 200 });
      }
      if (url.includes('/rest/v1/subscriptions') || url.includes('/rest/v1/profiles')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes('/storage/v1/object/upload/sign/videos/raw/')) {
        return new Response(
          JSON.stringify({ url: '/object/upload/sign/videos/raw/iphone.mov?token=mov-tok' }),
          { status: 200 }
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const req = new Request('https://pulse.video/api/uploads/sign', {
      method: 'POST',
      headers: {
        origin: 'https://pulse.video',
        cookie: `__Host-pulse_access=jwt; __Host-pulse_csrf=${csrf}`,
        'x-csrf-token': csrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fileName: 'IMG_4021.MOV',
        fileSize: 8 * 1024 * 1024,
        mimeType: 'video/quicktime',
        prefix: 'raw',
      }),
    });

    const res = await signUploadHandler({
      request: req,
      env: {
        SUPABASE_URL: 'https://test.supabase.co',
        SUPABASE_ANON_KEY: 'anon',
        SUPABASE_SERVICE_ROLE_KEY: 'service',
      },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { path: string; uploadUrl: string };
    expect(body.path).toMatch(/^raw\/.+\.mov$/);
    expect(body.uploadUrl).toContain('token=mov-tok');
  });

  it('blocks /media/videos/restricted/* on public proxy while allowing .mov public raw media', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('mov-bytes', { status: 200, headers: { 'Content-Type': 'video/quicktime' } })
    );

    const blockedRes = await mediaProxyHandler({
      request: new Request('https://pulse.video/media/videos/restricted/vid-1/master.m3u8'),
      env: { SUPABASE_URL: 'https://test.supabase.co' },
      params: { path: ['videos', 'restricted', 'vid-1', 'master.m3u8'] },
    });
    expect(blockedRes.status).toBe(403);
    expect(fetchSpy).not.toHaveBeenCalled();

    const movRes = await mediaProxyHandler({
      request: new Request('https://pulse.video/media/videos/raw/clip.mov'),
      env: { SUPABASE_URL: 'https://test.supabase.co' },
      params: { path: ['videos', 'raw', 'clip.mov'] },
    });
    expect(movRes.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it('permits configured VAST ad networks in CSP connect-src without wildcarding connect-src', () => {
    const csp = SECURITY_HEADERS['Content-Security-Policy'];
    expect(csp).toContain('https://s.magsrv.com');
    expect(csp).toContain('https://*.exoclick.com');
    expect(csp).toContain('https://*.trafficjunky.net');
    expect(csp).toContain('https://*.trafficstars.com');
    expect(csp).toContain('https://*.ad-sfw.com');
    expect(csp).not.toMatch(/connect-src[^;]*\shttps:\s*;/);

    const headersFile = readFileSync(resolve(process.cwd(), 'public/_headers'), 'utf-8');
    expect(headersFile).toContain('https://s.magsrv.com');
    expect(headersFile).toContain('https://*.trafficjunky.net');
  });

  it('verifies Stripe checkout return (?payment=success&session_id=cs_...) and cleans URL params', async () => {
    const verifySpy = vi
      .spyOn(paymentsModule, 'verifyPayment')
      .mockResolvedValue({ ok: true, error: null, expiresAt: '2027-01-06T00:00:00Z' });
    const refreshSpy = vi.spyOn(sessionService, 'refresh').mockResolvedValue({
      user: { id: 'u-1', email: 'u@pulse.video' },
      tier: 'pro',
      loading: false,
      error: null,
    });
    const onVerified = vi.fn();

    window.history.replaceState(
      null,
      '',
      '/?payment=success&provider=stripe&session_id=cs_test_live_99'
    );

    renderHook(() => usePaymentReturn(true, onVerified));

    await waitFor(() => {
      expect(verifySpy).toHaveBeenCalledWith('cs_test_live_99', 'stripe');
      expect(refreshSpy).toHaveBeenCalled();
      expect(onVerified).toHaveBeenCalledOnce();
    });

    expect(window.location.search).toBe('');
  });

  it('deletes Supabase Auth user via POST /api/auth/delete-account and clears auth cookies', async () => {
    expect(matchPagesRoute('/api/auth/delete-account')?.modulePath).toBe(
      './functions/api/auth/delete-account.ts'
    );

    const csrf = 'csrf-del-999';
    let deletedAdminUrl = '';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/auth/v1/user')) {
        return new Response(JSON.stringify({ id: 'user-to-delete', email: 'bye@pulse.video' }), {
          status: 200,
        });
      }
      if (url.includes('/rest/v1/subscriptions')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes('/auth/v1/admin/users/user-to-delete') && init?.method === 'DELETE') {
        deletedAdminUrl = url;
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    });

    const req = new Request('https://pulse.video/api/auth/delete-account', {
      method: 'POST',
      headers: {
        origin: 'https://pulse.video',
        cookie: `__Host-pulse_access=valid-jwt; __Host-pulse_csrf=${csrf}`,
        'x-csrf-token': csrf,
        'Content-Type': 'application/json',
      },
    });

    const res = await deleteAccountHandler({
      request: req,
      env: {
        SUPABASE_URL: 'https://test.supabase.co',
        SUPABASE_ANON_KEY: 'anon-key',
        SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
      },
    });

    expect(res.status).toBe(200);
    expect(deletedAdminUrl).toContain('/auth/v1/admin/users/user-to-delete');
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
  });

  it('wires Help & Feedback link in AboutSection to open SupportScreen', () => {
    const onOpenSupport = vi.fn();
    render(<AboutSection onOpenSupport={onOpenSupport} />);

    const helpLink = screen.getByText('Help & Feedback');
    fireEvent.click(helpLink);
    expect(onOpenSupport).toHaveBeenCalledOnce();
  });
});
