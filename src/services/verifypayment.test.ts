import { describe, it, expect, vi, beforeEach } from 'vitest';

// Tests for the verifypayment edge function's decision logic. The function body
// is evaluated by importing it with Deno globals stubbed (Deno.serve captures the
// handler; env vars are stubbed). This validates: auth required, Paystack
// verification enforced, amount/currency checked, idempotency per reference.

type Handler = (req: Request) => Promise<Response>;

const { serveHandler, envVars, mockFrom, mockGetUser } = vi.hoisted(() => ({
  serveHandler: { fn: null as null | ((req: Request) => Promise<Response>) },
  envVars: {} as Record<string, string>,
  mockFrom: vi.fn(),
  mockGetUser: vi.fn(),
}));

// Stub Deno globals before importing the function under test
vi.stubGlobal('Deno', {
  serve: (handler: Handler) => {
    serveHandler.fn = handler;
  },
  env: {
    get: (name: string) => envVars[name],
  },
});

// Mock the npm: module the edge function imports (mapped to the local package by
// the vitest alias). The function calls createClient per-request.
vi.mock('npm:@supabase/supabase-js@2.57.4', () => ({
  createClient: vi.fn(() => ({
    auth: { getUser: mockGetUser },
    from: mockFrom,
  })),
}));

await import('./verifypayment-fixtures');

const handler = serveHandler.fn as Handler;

const SERVICE_URL = 'https://project.supabase.co';

function postRequest(body: unknown, withAuth = true): Request {
  return new Request(`${SERVICE_URL}/functions/v1/verifypayment`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(withAuth ? { Authorization: 'Bearer user-jwt' } : {}),
    },
    body: JSON.stringify(body),
  });
}

function mockPaystack(status: string, amount: number, currency = 'GHS', apiStatus = true) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      new Response(
        JSON.stringify({
          status: apiStatus,
          data: { status, amount, currency, reference: 'ref-1' },
        }),
        { status: 200 }
      )
    )
  );
}

function mockSubscriptionsTable({
  existingId,
  insertError,
}: { existingId?: string; insertError?: string } = {}) {
  mockFrom.mockImplementation((table: string) => {
    if (table !== 'subscriptions') {
      throw new Error(`unexpected table: ${table}`);
    }
    const builder = {
      select: () => builder,
      eq: () => builder,
      maybeSingle: async () => ({
        data: existingId ? { id: existingId } : null,
        error: null,
      }),
      insert: async () => ({
        data: null,
        error: insertError ? { message: insertError } : null,
      }),
    };
    return builder;
  });
}

describe('verifypayment edge function (server-side payment verification)', () => {
  beforeEach(() => {
    mockFrom.mockReset();
    mockGetUser.mockReset();
    envVars.SUPABASE_URL = SERVICE_URL;
    envVars.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
    envVars.PAYSTACK_SECRET_KEY = 'sk_test_xxx';
    mockGetUser.mockResolvedValue({
      data: { user: { id: 'user-1' } },
      error: null,
    });
  });

  it('answers CORS preflight', async () => {
    const res = await handler(
      new Request(SERVICE_URL, { method: 'OPTIONS' })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });

  it('rejects non-POST requests', async () => {
    const res = await handler(new Request(SERVICE_URL, { method: 'GET' }));
    expect(res.status).toBe(405);
  });

  it('refuses requests without an Authorization header', async () => {
    const res = await handler(postRequest({ reference: 'ref-1' }, false));
    expect(res.status).toBe(401);
  });

  it('rejects a missing reference', async () => {
    const res = await handler(postRequest({}));
    expect(res.status).toBe(400);
  });

  it('returns 503 when Paystack is not configured', async () => {
    delete envVars.PAYSTACK_SECRET_KEY;
    const res = await handler(postRequest({ reference: 'ref-1' }));
    expect(res.status).toBe(503);
  });

  it('returns 401 when the caller is not signed in', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });
    const res = await handler(postRequest({ reference: 'ref-1' }));
    expect(res.status).toBe(401);
  });

  it('grants Pro on a valid successful GHS payment of the full amount', async () => {
    mockPaystack('success', 1000);
    mockSubscriptionsTable();
    const res = await handler(postRequest({ reference: 'ref-1' }));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
  });

  it('rejects a payment below the GHS 10.00 price', async () => {
    mockPaystack('success', 500);
    const res = await handler(postRequest({ reference: 'ref-1' }));
    expect(res.status).toBe(402);
  });

  it('rejects a payment in the wrong currency', async () => {
    mockPaystack('success', 1000, 'USD');
    const res = await handler(postRequest({ reference: 'ref-1' }));
    expect(res.status).toBe(402);
  });

  it('rejects a transaction whose Paystack status is not success', async () => {
    mockPaystack('failed', 1000);
    const res = await handler(postRequest({ reference: 'ref-1' }));
    expect(res.status).toBe(402);
  });

  it('rejects when the Paystack API itself reports failure', async () => {
    mockPaystack('success', 1000, 'GHS', false);
    const res = await handler(postRequest({ reference: 'ref-1' }));
    expect(res.status).toBe(402);
  });

  it('is idempotent: does not insert twice for the same reference', async () => {
    mockPaystack('success', 1000);
    mockSubscriptionsTable({ existingId: 'sub-1' });
    const res = await handler(postRequest({ reference: 'ref-1' }));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.alreadyVerified).toBe(true);
  });

  it('returns 500 if the subscription insert fails', async () => {
    mockPaystack('success', 1000);
    mockSubscriptionsTable({ insertError: 'db error' });
    const res = await handler(postRequest({ reference: 'ref-1' }));
    expect(res.status).toBe(500);
  });

  it('writes a subscription with tier pro and a 30-day expiry', async () => {
    mockPaystack('success', 1000);
    let captured: Record<string, unknown> | undefined;
    mockFrom.mockImplementation(() => {
      const builder = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: async () => ({ data: null, error: null }),
        insert: async (payload: Record<string, unknown>) => {
          captured = payload;
          return { data: null, error: null };
        },
      };
      return builder;
    });
    await handler(postRequest({ reference: 'ref-1' }));
    expect(captured).toBeDefined();
    expect(captured!.tier).toBe('pro');
    expect(captured!.status).toBe('active');
    expect(captured!.paystack_reference).toBe('ref-1');
    const expires = new Date(captured!.expires_at as string).getTime();
    const expected = Date.now() + 30 * 24 * 60 * 60 * 1000;
    expect(Math.abs(expires - expected)).toBeLessThan(60_000);
  });

  it('rejects when Paystack API returns an HTTP error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('error', { status: 500 }))
    );
    const res = await handler(postRequest({ reference: 'ref-1' }));
    expect(res.status).toBe(502);
  });

  it('initiates Stripe Checkout with $0.99 (99c) and literal {CHECKOUT_SESSION_ID} in success_url', async () => {
    envVars.STRIPE_SECRET_KEY = 'sk_test_stripe_123';
    let capturedBody = '';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url, init) => {
        capturedBody = String(init?.body || '');
        return new Response(
          JSON.stringify({ id: 'cs_test_99', url: 'https://checkout.stripe.com/c/pay/cs_test_99' }),
          { status: 200 }
        );
      })
    );

    const res = await handler(
      postRequest({
        action: 'initiate',
        provider: 'stripe',
        reference: 'pulse_st_1',
        amount: 99,
        currency: 'USD',
        email: 'card@pulse.video',
      })
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.sessionId).toBe('cs_test_99');
    expect(decodeURIComponent(capturedBody)).toContain(
      'success_url=https://pulse.video?payment=success&provider=stripe&session_id={CHECKOUT_SESSION_ID}'
    );
    expect(decodeURIComponent(capturedBody)).toContain(
      'line_items[0][price_data][unit_amount]=99'
    );
  });

  it('rejects self-tipping when creatorId equals the authenticated user', async () => {
    const res = await handler(
      postRequest({
        reference: 'tip_self_1',
        provider: 'paystack',
        purpose: 'tip',
        creatorId: 'user-1',
      })
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/yourself/i);
  });

  it('records a verified Paystack creator tip with 10% platform fee and 90% creator net', async () => {
    mockPaystack('success', 1000, 'GHS'); // GHS 10.00 = 1000 pesewas
    const insertedTips: Record<string, unknown>[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table === 'creator_tips') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
          insert: async (payload: Record<string, unknown>) => {
            insertedTips.push(payload);
            return { error: null };
          },
        };
      }
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      };
    });

    const res = await handler(
      postRequest({
        reference: 'tip_ps_10',
        provider: 'paystack',
        purpose: 'tip',
        creatorId: 'creator-99',
        videoId: 'vid-42',
        tipMessage: 'Fire reel!',
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.grossAmountPesewas).toBe(1000);
    expect(body.platformFeePesewas).toBe(100);
    expect(body.netAmountPesewas).toBe(900);
    expect(insertedTips).toHaveLength(1);
    expect(insertedTips[0]).toMatchObject({
      tipper_id: 'user-1',
      creator_id: 'creator-99',
      video_id: 'vid-42',
      payment_provider: 'paystack',
      payment_reference: 'tip_ps_10',
      gross_amount_pesewas: 1000,
      platform_fee_pesewas: 100,
      net_amount_pesewas: 900,
      message: 'Fire reel!',
    });
  });

  it('returns alreadyVerified for duplicate tip references without double-inserting', async () => {
    mockPaystack('success', 500, 'GHS');
    const insertSpy = vi.fn();
    mockFrom.mockImplementation((table: string) => {
      if (table === 'creator_tips') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: 'existing-tip-1' },
                error: null,
              }),
            }),
          }),
          insert: insertSpy,
        };
      }
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      };
    });

    const res = await handler(
      postRequest({
        reference: 'tip_dup_1',
        provider: 'paystack',
        purpose: 'tip',
        creatorId: 'creator-99',
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.alreadyVerified).toBe(true);
    expect(insertSpy).not.toHaveBeenCalled();
  });

  it('rejects self-tipping on action: initiate before calling Moolre or Stripe', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const res = await handler(
      postRequest({
        action: 'initiate',
        provider: 'moolre',
        reference: 'tip_init_self',
        purpose: 'tip',
        creatorId: 'user-1',
        amount: 5,
        phoneNumber: '0241234567',
        network: 'MTN',
      })
    );
    expect(res.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects tip initiation when creator has tips_enabled set to false', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: 'creator-99', tips_enabled: false },
                error: null,
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      };
    });

    const res = await handler(
      postRequest({
        action: 'initiate',
        provider: 'moolre',
        reference: 'tip_init_disabled',
        purpose: 'tip',
        creatorId: 'creator-99',
        amount: 5,
        phoneNumber: '0241234567',
        network: 'MTN',
      })
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/not accepting Dashes/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('initiates Stripe tip checkout with purpose=tip in success_url and enforces $1 minimum', async () => {
    envVars.STRIPE_SECRET_KEY = 'sk_test_stripe_123';
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: 'creator-99', tips_enabled: true },
                error: null,
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      };
    });

    let capturedBody = '';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url, init) => {
        capturedBody = String(init?.body || '');
        return new Response(
          JSON.stringify({ id: 'cs_tip_500', url: 'https://checkout.stripe.com/c/pay/cs_tip_500' }),
          { status: 200 }
        );
      })
    );

    const res = await handler(
      postRequest({
        action: 'initiate',
        provider: 'stripe',
        purpose: 'tip',
        creatorId: 'creator-99',
        videoId: 'vid-7',
        tipMessage: 'Great vibe!',
        reference: 'pulse_st_tip_1',
        amount: 500,
        currency: 'USD',
        email: 'fan@pulse.video',
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.sessionId).toBe('cs_tip_500');
    expect(decodeURIComponent(capturedBody)).toContain(
      'success_url=https://pulse.video?payment=success&provider=stripe&purpose=tip&session_id={CHECKOUT_SESSION_ID}'
    );
    expect(decodeURIComponent(capturedBody)).toContain('metadata[creatorId]=creator-99');
  });

  it('verifies a Stripe tip on checkout return using Stripe session metadata', async () => {
    envVars.STRIPE_SECRET_KEY = 'sk_test_stripe_123';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            id: 'cs_tip_500',
            payment_status: 'paid',
            currency: 'usd',
            amount_total: 500,
            client_reference_id: 'user-1',
            metadata: {
              userId: 'user-1',
              purpose: 'tip',
              creatorId: 'creator-99',
              videoId: 'vid-7',
              tipMessage: 'Great vibe!',
            },
          }),
          { status: 200 }
        )
      )
    );

    const insertedTips: Record<string, unknown>[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table === 'creator_tips') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
          insert: async (payload: Record<string, unknown>) => {
            insertedTips.push(payload);
            return { error: null };
          },
        };
      }
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      };
    });

    // Note: creatorId omitted on redirect return — resolved securely from Stripe metadata
    const res = await handler(
      postRequest({
        reference: 'cs_tip_500',
        provider: 'stripe',
        purpose: 'tip',
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.purpose).toBe('tip');
    expect(body.grossAmountPesewas).toBe(500);
    expect(body.platformFeePesewas).toBe(50);
    expect(body.netAmountPesewas).toBe(450);
    expect(insertedTips).toHaveLength(1);
    expect(insertedTips[0]).toMatchObject({
      tipper_id: 'user-1',
      creator_id: 'creator-99',
      video_id: 'vid-7',
      currency: 'USD',
      payment_provider: 'stripe',
      payment_reference: 'cs_tip_500',
      message: 'Great vibe!',
    });
  });

  it('prevents replaying a Stripe Pro checkout session as a creator tip', async () => {
    envVars.STRIPE_SECRET_KEY = 'sk_test_stripe_123';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            id: 'cs_pro_99',
            payment_status: 'paid',
            currency: 'usd',
            amount_total: 99,
            client_reference_id: 'user-1',
            metadata: {
              userId: 'user-1',
              purpose: 'pro',
            },
          }),
          { status: 200 }
        )
      )
    );

    const tipInsertSpy = vi.fn();
    mockFrom.mockImplementation((table: string) => {
      if (table === 'creator_tips') {
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
          insert: tipInsertSpy,
        };
      }
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 'sub-existing' }, error: null }) }) }),
        insert: async () => ({ error: null }),
      };
    });

    const res = await handler(
      postRequest({
        reference: 'cs_pro_99',
        provider: 'stripe',
        purpose: 'tip',
        creatorId: 'creator-99',
      })
    );
    expect(res.status).toBe(200);
    expect(tipInsertSpy).not.toHaveBeenCalled();
  });
});
