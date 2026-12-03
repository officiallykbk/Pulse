import { beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet, onRequestPost } from '../functions/safety/report';
import { onRequestGet as getSafetyHelp } from '../functions/safety/index';
import { _resetRateLimitStore } from '../functions/_lib/rateLimit';

describe('outside-app safety intake', () => {
  const env = {
    SUPABASE_URL: 'https://pulse-test.supabase.co',
    SUPABASE_ANON_KEY: 'test-anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-key',
    RATE_LIMIT_SECRET: 'test-rate-limit-secret',
  };

  beforeEach(() => {
    _resetRateLimitStore();
    vi.restoreAllMocks();
  });

  it('renders a lightweight help center and no-account report form', async () => {
    const help = getSafetyHelp();
    expect(help.status).toBe(200);
    expect(await help.text()).toContain('Safety Help Center');

    const form = onRequestGet({ request: new Request('https://pulse.app/safety/report') });
    const html = await form.text();
    expect(html).toContain('Report a Pulse safety concern');
    expect(html).toContain('Non-consensual content');
    expect(html).toContain('No account is required');
    expect(html).not.toContain('<script');
  });

  it('submits a Pulse watch link through the shared safety endpoint', async () => {
    let inserted: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url).includes('/rest/v1/reports') && init?.method !== 'POST') {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (String(url).includes('/rest/v1/reports') && init?.method === 'POST') {
        inserted = JSON.parse(String(init.body)) as Array<Record<string, unknown>>;
        return new Response(JSON.stringify([{
          id: 'outside-report-1',
          public_reference: 'PS-OUTSIDE01',
        }]), { status: 201 });
      }
      return new Response('Not found', { status: 404 });
    });

    const body = new URLSearchParams({
      targetType: 'video',
      targetValue: 'https://pulse.app/watch/video-outside-1',
      category: 'non_consensual_content',
      details: 'This content involves me.',
      involvesReporter: 'yes',
    });
    const response = await onRequestPost({
      request: new Request('https://pulse.app/safety/report', {
        method: 'POST',
        headers: {
          Origin: 'https://pulse.app',
          'CF-Connecting-IP': '203.0.113.88',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
      }),
      env,
    });

    expect(response.status).toBe(201);
    expect(await response.text()).toContain('PS-OUTSIDE01');
    expect(inserted[0]).toMatchObject({
      target_type: 'video',
      target_id: 'video-outside-1',
      category_code: 'non_consensual_content',
      source: 'external_form',
      is_anonymous: true,
    });
  });
});
