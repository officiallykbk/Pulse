import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CreatorStudioScreen } from '@/components/CreatorStudioScreen';
import { TipCreatorModal } from '@/components/TipCreatorModal';
import { AdminDashboard } from '@/components/AdminDashboard';
import { usePaymentReturn } from '@/hooks/usePaymentReturn';
import * as stripeService from '@/services/stripe';
import * as paymentsService from '@/services/payments';
import * as moderationService from '@/services/adminModeration';

const mockGetCreatorStudioOverview = vi.fn();
const mockGetCreatorPayoutProfile = vi.fn();
const mockSaveCreatorPayoutProfile = vi.fn();
const mockGetReceivedCreatorTips = vi.fn();
const mockGetCreatorPayoutSummary = vi.fn();
const mockGetCreatorPayoutRequests = vi.fn();
const mockRequestCreatorPayout = vi.fn();

vi.mock('@/services/creatorStudioService', () => ({
  MIN_PAYOUT_PESEWAS: 2000,
  getCreatorStudioOverview: (...args: unknown[]) => mockGetCreatorStudioOverview(...args),
  getCreatorPayoutProfile: (...args: unknown[]) => mockGetCreatorPayoutProfile(...args),
  saveCreatorPayoutProfile: (...args: unknown[]) => mockSaveCreatorPayoutProfile(...args),
  getReceivedCreatorTips: (...args: unknown[]) => mockGetReceivedCreatorTips(...args),
  getCreatorPayoutSummary: (...args: unknown[]) => mockGetCreatorPayoutSummary(...args),
  getCreatorPayoutRequests: (...args: unknown[]) => mockGetCreatorPayoutRequests(...args),
  requestCreatorPayout: (...args: unknown[]) => mockRequestCreatorPayout(...args),
}));

const mockAuthGetUser = vi.fn();
const mockSupabaseFrom = vi.fn();

vi.mock('@/services/supabase', () => ({
  supabase: {
    auth: {
      getUser: (...args: unknown[]) => mockAuthGetUser(...args),
    },
    from: (...args: unknown[]) => mockSupabaseFrom(...args),
  },
}));

vi.mock('@/services/adminModeration', async (importOriginal) => {
  const actual = await importOriginal<typeof moderationService>();
  return {
    ...actual,
    getPendingReviewVideos: vi.fn().mockResolvedValue([]),
    getSafetyReports: vi.fn().mockResolvedValue([]),
    getVideosForModeration: vi.fn().mockResolvedValue([]),
    getRecentComments: vi.fn().mockResolvedValue([]),
    getProfilesForModeration: vi.fn().mockResolvedValue([]),
    getCreatorPayoutRequestsForAdmin: vi.fn().mockResolvedValue([]),
    processCreatorPayoutRequest: vi.fn(),
  };
});

function PaymentReturnHarness({ authReady, onVerified }: { authReady: boolean; onVerified?: () => void }) {
  usePaymentReturn(authReady, onVerified);
  return null;
}

describe('Wave 1: Payout Withdrawals, Stripe Card Tips & Moderation Inbox Trigger', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('VITE_MONETIZATION_ENABLED', 'true');
  });

  describe('SQL Migration 20261207000001', () => {
    const sql = readFileSync(
      resolve(
        process.cwd(),
        'supabase/migrations/20261207000001_wave1_payouts_and_moderation_notify.sql'
      ),
      'utf8'
    );

    it('creates creator_payout_requests with atomic lock RPC, GHS 20 min, and zero client write policies', () => {
      expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.creator_payout_requests');
      expect(sql).toContain('idx_creator_payout_requests_one_active');
      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.request_creator_payout');
      expect(sql).toContain('pg_advisory_xact_lock');
      expect(sql).toContain('v_min_pesewas constant integer := 2000');
      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.process_creator_payout_request');
      expect(sql).toContain('FOR UPDATE');
      expect(sql).not.toMatch(/CREATE POLICY .* ON public\.creator_payout_requests\s+FOR (INSERT|UPDATE|DELETE)/i);
    });

    it('creates trg_notify_on_moderation trigger on public.videos', () => {
      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.notify_on_video_moderation');
      expect(sql).toContain('CREATE TRIGGER trg_notify_on_moderation');
      expect(sql).toContain('AFTER UPDATE ON public.videos');
    });
  });

  describe('TipCreatorModal: Stripe Card Toggle', () => {
    it('switches to Card tab with USD presets and initiates Stripe Checkout for a tip', async () => {
      const assignSpy = vi.fn();
      const originalLocation = window.location;
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: { ...originalLocation, assign: assignSpy },
      });

      const stripeSpy = vi.spyOn(stripeService, 'createStripeSession').mockResolvedValueOnce({
        url: 'https://checkout.stripe.com/c/pay/cs_tip_500',
        sessionId: 'cs_tip_500',
      });

      render(
        <TipCreatorModal
          open={true}
          creatorId="creator-7"
          creatorName="Kofi Beats"
          videoId="vid-12"
          onClose={vi.fn()}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: /^Card$/i }));
      expect(screen.getByRole('button', { name: '$1' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '$5' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '$10' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: '$5' }));
      fireEvent.change(screen.getByPlaceholderText(/Add a short note/i), {
        target: { value: 'Keep dropping heat' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Dash \$5\.00 via Card/i }));

      await waitFor(() => {
        expect(stripeSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            amount: 500,
            currency: 'USD',
            purpose: 'tip',
            creatorId: 'creator-7',
            videoId: 'vid-12',
            tipMessage: 'Keep dropping heat',
          })
        );
      });
      expect(assignSpy).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_tip_500');

      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      });
    });
  });

  describe('usePaymentReturn: Stripe Tip Redirect', () => {
    it('verifies Stripe tip returns with purpose=tip and strips query params', async () => {
      const verifySpy = vi.spyOn(paymentsService, 'verifyPayment').mockResolvedValueOnce({
        ok: true,
        error: null,
        purpose: 'tip',
      });
      const onVerified = vi.fn();

      window.history.replaceState(
        null,
        '',
        '/?payment=success&provider=stripe&purpose=tip&session_id=cs_tip_abc'
      );

      render(<PaymentReturnHarness authReady={true} onVerified={onVerified} />);

      await waitFor(() => {
        expect(verifySpy).toHaveBeenCalledWith('cs_tip_abc', 'stripe', { purpose: 'tip' });
      });
      expect(onVerified).toHaveBeenCalledTimes(1);
      expect(window.location.search).toBe('');
    });
  });

  describe('CreatorStudioScreen: Payout Withdrawal UI', () => {
    it('shows available balance, submits a payout request, and renders payout history', async () => {
      mockAuthGetUser.mockResolvedValue({ data: { user: { id: 'creator-1' } } });
      mockSupabaseFrom.mockReturnValue({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { tips_enabled: true }, error: null }),
          }),
        }),
      });
      mockGetCreatorStudioOverview.mockResolvedValue({
        summary: {
          days: 30,
          video_count: 1,
          followers: 50,
          impressions: 500,
          views: 300,
          completes: 200,
          avg_completion_rate: 0.4,
          likes: 40,
          saves: 5,
          shares: 3,
          comments: 2,
          tips_net_pesewas: 4500,
          tips_count: 5,
          small_creator_boost_active: false,
        },
        videos: [],
      });
      mockGetCreatorPayoutProfile.mockResolvedValue({
        momo_network: 'MTN',
        momo_number: '0241234567',
        account_name: 'Ama Mensah',
      });
      mockGetReceivedCreatorTips.mockResolvedValue([]);
      mockGetCreatorPayoutSummary.mockResolvedValue({
        lifetime_net_pesewas: 4500,
        pending_payout_pesewas: 0,
        paid_payout_pesewas: 0,
        available_balance_pesewas: 4500,
        has_active_request: false,
        min_payout_pesewas: 2000,
      });
      mockGetCreatorPayoutRequests.mockResolvedValue([]);
      mockRequestCreatorPayout.mockResolvedValue({
        request: {
          id: 'payout-1',
          creator_id: 'creator-1',
          amount_pesewas: 3000,
          momo_network: 'MTN',
          momo_number: '0241234567',
          account_name: 'Ama Mensah',
          status: 'pending',
          admin_note: null,
          paid_reference: null,
          processed_by: null,
          created_at: '2026-12-07T00:00:00Z',
          processed_at: null,
        },
        available_balance_pesewas: 1500,
      });

      render(<CreatorStudioScreen onBack={vi.fn()} />);

      fireEvent.click(await screen.findByRole('button', { name: /Dash Earnings/i }));
      expect(await screen.findByText('Available Balance')).toBeInTheDocument();
      expect(screen.getByText('GHS 45.00')).toBeInTheDocument();

      const amountInput = screen.getByLabelText(/Withdrawal amount in GHS/i);
      fireEvent.change(amountInput, { target: { value: '30.00' } });
      fireEvent.click(screen.getByRole('button', { name: /Request Payout/i }));

      await waitFor(() => {
        expect(mockRequestCreatorPayout).toHaveBeenCalledWith(3000);
      });
      expect(await screen.findByText(/Payout History \(1\)/i)).toBeInTheDocument();
      expect(screen.getByText('Pending')).toBeInTheDocument();
    });
  });

  describe('AdminDashboard: Payouts Settlement Tab', () => {
    it('loads pending payouts and allows marking a request as paid with MoMo reference', async () => {
      mockAuthGetUser.mockResolvedValue({ data: { user: { id: 'admin-1' } } });
      mockSupabaseFrom.mockReturnValue({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { role: 'admin' }, error: null }),
          }),
        }),
      });
      (moderationService.getPendingReviewVideos as ReturnType<typeof vi.fn>).mockResolvedValue([]);
      (moderationService.getSafetyReports as ReturnType<typeof vi.fn>).mockResolvedValue([]);
      (moderationService.getVideosForModeration as ReturnType<typeof vi.fn>).mockResolvedValue([]);
      (moderationService.getCreatorPayoutRequestsForAdmin as ReturnType<typeof vi.fn>).mockResolvedValue([
        {
          id: 'payout-99',
          creator_id: 'creator-1',
          amount_pesewas: 3500,
          momo_network: 'MTN',
          momo_number: '0241234567',
          account_name: 'Ama Mensah',
          status: 'pending',
          admin_note: null,
          paid_reference: null,
          processed_by: null,
          created_at: '2026-12-07T00:00:00Z',
          processed_at: null,
          creator: { id: 'creator-1', display_name: 'Ama Mensah', avatar_url: null },
        },
      ]);
      (moderationService.processCreatorPayoutRequest as ReturnType<typeof vi.fn>).mockResolvedValue({
        id: 'payout-99',
        status: 'paid',
        paid_reference: 'MOMO-REF-8841',
        processed_at: '2026-12-07T01:00:00Z',
      });

      render(<AdminDashboard onBack={vi.fn()} />);

      fireEvent.click(await screen.findByRole('button', { name: /Payouts/i }));
      expect(await screen.findByText('GHS 35.00')).toBeInTheDocument();
      expect(screen.getByText('Ama Mensah')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Mark Paid/i }));
      fireEvent.change(screen.getByPlaceholderText(/MoMo transaction reference/i), {
        target: { value: 'MOMO-REF-8841' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Confirm Paid/i }));

      await waitFor(() => {
        expect(moderationService.processCreatorPayoutRequest).toHaveBeenCalledWith(
          'payout-99',
          'paid',
          { paidReference: 'MOMO-REF-8841' }
        );
      });
    });
  });
});
