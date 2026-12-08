import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Bookmark,
  Eye,
  Film,
  Gift,
  Heart,
  Loader2,
  LogIn,
  Send,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import { isMonetizationEnabled } from '@/config/features';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import { supabase } from '@/services/supabase';
import {
  getCreatorPayoutProfile,
  getCreatorPayoutRequests,
  getCreatorPayoutSummary,
  getCreatorStudioOverview,
  getReceivedCreatorTips,
  MIN_PAYOUT_PESEWAS,
  requestCreatorPayout,
  saveCreatorPayoutProfile,
  type CreatorPayoutSummary,
  type CreatorStudioOverview,
} from '@/services/creatorStudioService';
import type { MobileNetwork } from '@/services/moolre';
import type { CreatorPayoutRequest, CreatorPayoutStatus, CreatorTipRecord } from '@/types';

interface CreatorStudioScreenProps {
  signedIn?: boolean;
  onSignIn?: () => void;
  onBack: () => void;
}

type StudioTab = 'performance' | 'earnings';

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace('.0', '')}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace('.0', '')}K`;
  return String(n);
}

function formatGhsFromPesewas(pesewas: number): string {
  return `GHS ${(pesewas / 100).toFixed(2)}`;
}

function formatTipAmount(pesewas: number, currency?: string): string {
  if ((currency || '').toUpperCase() === 'USD') {
    return `$${(pesewas / 100).toFixed(2)}`;
  }
  return formatGhsFromPesewas(pesewas);
}

const PAYOUT_STATUS_STYLE: Record<CreatorPayoutStatus, string> = {
  pending: 'bg-amber-500/15 text-amber-300',
  processing: 'bg-accent/15 text-accent',
  paid: 'bg-success/15 text-success',
  rejected: 'bg-error/15 text-error',
};

const PAYOUT_STATUS_LABEL: Record<CreatorPayoutStatus, string> = {
  pending: 'Pending',
  processing: 'Processing',
  paid: 'Paid',
  rejected: 'Declined',
};

/** Creator Studio dashboard displaying reach, completion rates, discovery boosts, and MoMo Dash payouts. */
export function CreatorStudioScreen({ signedIn = true, onSignIn, onBack }: CreatorStudioScreenProps) {
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [tab, setTab] = useState<StudioTab>('performance');
  const [overview, setOverview] = useState<CreatorStudioOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [userId, setUserId] = useState<string | null>(null);
  const [tipsEnabled, setTipsEnabled] = useState(false);
  const [momoNetwork, setMomoNetwork] = useState<MobileNetwork>('MTN');
  const [momoNumber, setMomoNumber] = useState('');
  const [accountName, setAccountName] = useState('');
  const [hasSavedPayoutProfile, setHasSavedPayoutProfile] = useState(false);
  const [savingPayout, setSavingPayout] = useState(false);
  const [receivedTips, setReceivedTips] = useState<CreatorTipRecord[]>([]);
  const [payoutSummary, setPayoutSummary] = useState<CreatorPayoutSummary>({
    lifetime_net_pesewas: 0,
    pending_payout_pesewas: 0,
    paid_payout_pesewas: 0,
    available_balance_pesewas: 0,
    has_active_request: false,
    min_payout_pesewas: MIN_PAYOUT_PESEWAS,
  });
  const [payoutRequests, setPayoutRequests] = useState<CreatorPayoutRequest[]>([]);
  const [withdrawAmountGhs, setWithdrawAmountGhs] = useState('');
  const [requestingPayout, setRequestingPayout] = useState(false);

  const loadData = useCallback(async (selectedDays: number) => {
    if (!signedIn) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await getCreatorStudioOverview(selectedDays);
      setOverview(data);

      const { data: authData } = await supabase.auth.getUser();
      const uid = authData?.user?.id ?? null;
      setUserId(uid);

      if (uid) {
        const [{ data: profile }, payout, tips, pSummary, pRequests] = await Promise.all([
          supabase.from('profiles').select('tips_enabled').eq('id', uid).maybeSingle(),
          getCreatorPayoutProfile(uid),
          getReceivedCreatorTips(uid),
          typeof getCreatorPayoutSummary === 'function'
            ? getCreatorPayoutSummary()
            : Promise.resolve<CreatorPayoutSummary>({
                lifetime_net_pesewas: data.summary.tips_net_pesewas,
                pending_payout_pesewas: 0,
                paid_payout_pesewas: 0,
                available_balance_pesewas: data.summary.tips_net_pesewas,
                has_active_request: false,
                min_payout_pesewas: MIN_PAYOUT_PESEWAS,
              }),
          typeof getCreatorPayoutRequests === 'function'
            ? getCreatorPayoutRequests(uid)
            : Promise.resolve<CreatorPayoutRequest[]>([]),
        ]);
        setTipsEnabled(Boolean(profile?.tips_enabled));
        if (payout) {
          setMomoNetwork(payout.momo_network);
          setMomoNumber(payout.momo_number);
          setAccountName(payout.account_name);
          setHasSavedPayoutProfile(true);
        } else {
          setHasSavedPayoutProfile(false);
        }
        setReceivedTips(tips);
        setPayoutSummary(pSummary);
        setPayoutRequests(pRequests);
        setWithdrawAmountGhs(
          pSummary.available_balance_pesewas >= pSummary.min_payout_pesewas
            ? (pSummary.available_balance_pesewas / 100).toFixed(2)
            : ''
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Creator Studio');
    } finally {
      setLoading(false);
    }
  }, [signedIn]);

  useEffect(() => {
    void loadData(days);
  }, [days, loadData]);

  const handleSavePayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId) return;
    setSavingPayout(true);
    try {
      await saveCreatorPayoutProfile(
        userId,
        { momo_network: momoNetwork, momo_number: momoNumber, account_name: accountName },
        tipsEnabled
      );
      if (momoNumber.trim() && accountName.trim()) {
        setHasSavedPayoutProfile(true);
      }
      toast.success('MoMo payout settings saved');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save payout settings');
    } finally {
      setSavingPayout(false);
    }
  };

  const handleRequestPayout = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedGhs = Number.parseFloat(withdrawAmountGhs);
    const amountPesewas = Math.round(parsedGhs * 100);
    if (!Number.isFinite(parsedGhs) || amountPesewas < payoutSummary.min_payout_pesewas) {
      toast.error(`Minimum withdrawal is ${formatGhsFromPesewas(payoutSummary.min_payout_pesewas)}`);
      return;
    }
    if (amountPesewas > payoutSummary.available_balance_pesewas) {
      toast.error('Amount exceeds your available balance');
      return;
    }

    setRequestingPayout(true);
    try {
      const result = await requestCreatorPayout(amountPesewas);
      setPayoutRequests((prev) => [result.request, ...prev]);
      setPayoutSummary((prev) => ({
        ...prev,
        available_balance_pesewas: result.available_balance_pesewas,
        pending_payout_pesewas: prev.pending_payout_pesewas + result.request.amount_pesewas,
        has_active_request: true,
      }));
      setWithdrawAmountGhs('');
      toast.success(`Payout request for ${formatGhsFromPesewas(result.request.amount_pesewas)} submitted`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not submit payout request');
    } finally {
      setRequestingPayout(false);
    }
  };

  if (!signedIn) {
    return (
      <div
        className="flex h-full flex-col items-center justify-center bg-black px-6 pb-24 text-center text-white"
        style={{ paddingTop: 'max(1.5rem, env(safe-area-inset-top))' }}
      >
        <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-surface-raised">
          <BarChart3 className="h-8 w-8 text-white/40" />
        </div>
        <h2 className="mb-2 text-lg font-semibold text-white">Creator Studio</h2>
        <p className="mb-6 max-w-xs text-sm text-white/50">
          Sign in to view reel impressions, completion rates, and Mobile Money Dash payouts.
        </p>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="rounded-full bg-surface-raised px-5 py-2.5 text-sm font-semibold text-white/80 hover:bg-surface-elevated"
          >
            Back
          </button>
          {onSignIn && (
            <button
              type="button"
              onClick={onSignIn}
              className="flex items-center gap-2 rounded-full bg-accent px-6 py-2.5 text-sm font-semibold text-white transition-colors active:bg-accent-hover"
            >
              <LogIn className="h-4 w-4" />
              Sign In
            </button>
          )}
        </div>
      </div>
    );
  }

  const summary = overview?.summary;
  const completionPct = Math.min(100, Math.max(0, Math.round((summary?.avg_completion_rate ?? 0) * 100)));

  return (
    <div
      className="h-full overflow-y-auto overscroll-y-contain bg-black px-4 pb-24 text-white"
      style={{ paddingTop: 'max(1.5rem, env(safe-area-inset-top))' }}
    >
      <div className="mx-auto max-w-md">
        {/* Header */}
        <div className="mb-5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              aria-label="Go back"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-raised transition-colors active:bg-surface-elevated"
            >
              <ArrowLeft className="h-5 w-5 text-white" />
            </button>
            <div>
              <h1 className="text-xl font-bold text-white">Creator Studio</h1>
              <p className="text-xs text-white/45">Reach, retention, and Dash earnings</p>
            </div>
          </div>

          <div className="flex rounded-lg bg-surface-raised p-0.5 text-[11px] font-semibold">
            {([7, 30, 90] as const).map((windowDays) => (
              <button
                key={windowDays}
                type="button"
                onClick={() => setDays(windowDays)}
                className={`rounded-md px-2.5 py-1 transition-colors ${
                  days === windowDays ? 'bg-accent text-white' : 'text-white/50 hover:text-white'
                }`}
              >
                {windowDays}d
              </button>
            ))}
          </div>
        </div>

        {/* Sub-navigation */}
        {isMonetizationEnabled() && (
          <div className="mb-5 grid grid-cols-2 rounded-xl bg-surface-raised p-1">
            <button
              type="button"
              onClick={() => setTab('performance')}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
                tab === 'performance' ? 'bg-accent text-white' : 'text-white/60 hover:text-white'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              Performance
            </button>
            <button
              type="button"
              onClick={() => setTab('earnings')}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
                tab === 'earnings' ? 'bg-accent text-white' : 'text-white/60 hover:text-white'
              }`}
            >
              <Wallet className="h-3.5 w-3.5" />
              Dash Earnings
            </button>
          </div>
        )}

        {loading && (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-7 w-7 animate-spin text-accent" />
          </div>
        )}

        {!loading && error && (
          <div className="rounded-xl border border-error/30 bg-error/10 p-4 text-center text-xs text-error">
            {error}
          </div>
        )}

        {!loading && !error && summary && tab === 'performance' && (
          <div className="space-y-4">
            {summary.small_creator_boost_active && (
              <div className="flex items-start gap-2.5 rounded-xl border border-accent/30 bg-accent/10 p-3">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                <div className="text-xs leading-relaxed text-white/85">
                  <strong className="text-white">Small-Creator Discovery Boost Active:</strong> Pulse reserves 1 in 10 For You slots for emerging creators under 20 total views.
                </div>
              </div>
            )}

            {/* KPI Grid */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-xl bg-surface-raised p-3.5">
                <p className="text-[11px] text-white/45">Impressions ({days}d)</p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-white">{formatCompact(summary.impressions)}</p>
                <p className="mt-0.5 text-[11px] text-white/40">{formatCompact(summary.views)} views</p>
              </div>
              <div className="rounded-xl bg-surface-raised p-3.5">
                <p className="text-[11px] text-white/45">Avg Completion</p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-accent">{completionPct}%</p>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div className="h-full bg-accent" style={{ width: `${Math.min(100, completionPct)}%` }} />
                </div>
              </div>
              <div className="rounded-xl bg-surface-raised p-3.5">
                <p className="text-[11px] text-white/45">Saves &amp; Shares</p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-white">
                  {formatCompact(summary.saves + summary.shares)}
                </p>
                <p className="mt-0.5 text-[11px] text-white/40">
                  {formatCompact(summary.saves)} saves · {formatCompact(summary.shares)} shares
                </p>
              </div>
              <div className="rounded-xl bg-surface-raised p-3.5">
                <p className="text-[11px] text-white/45">Followers</p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-white">{formatCompact(summary.followers)}</p>
                <p className="mt-0.5 text-[11px] text-white/40">{formatCompact(summary.likes)} likes</p>
              </div>
            </div>

            {/* Per-Video Performance List */}
            <div>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/45">
                Video Breakdown ({overview.videos.length})
              </h2>
              {overview.videos.length === 0 ? (
                <div className="rounded-xl bg-surface-raised p-6 text-center text-xs text-white/45">
                  Upload your first reel to unlock reach and completion insights.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {overview.videos.map((v) => {
                    const pct = Math.round((v.completion_rate || 0) * 100);
                    return (
                      <div key={v.id} className="rounded-xl border border-white/5 bg-surface-raised p-3">
                        <div className="flex items-center gap-3">
                          <div className="h-12 w-16 shrink-0 overflow-hidden rounded-lg bg-black">
                            {v.thumbnail_url ? (
                              <img src={resolveMediaUrl(v.thumbnail_url)} alt={v.title} className="h-full w-full object-cover" />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center">
                                <Film className="h-4 w-4 text-white/20" />
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-white">{v.title}</p>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-white/50">
                              <span className="flex items-center gap-0.5"><Eye className="h-3 w-3" />{formatCompact(v.impressions)}</span>
                              <span className="flex items-center gap-0.5"><Heart className="h-3 w-3" />{formatCompact(v.likes)}</span>
                              <span className="flex items-center gap-0.5"><Bookmark className="h-3 w-3" />{formatCompact(v.saves)}</span>
                              <span className="flex items-center gap-0.5"><Send className="h-3 w-3" />{formatCompact(v.shares)}</span>
                            </div>
                          </div>
                          <div className="text-right">
                            <span className="text-xs font-bold tabular-nums text-accent">{pct}%</span>
                            <span className="block text-[9px] text-white/40">watched</span>
                          </div>
                        </div>
                        <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/10">
                          <div className="h-full bg-accent/80" style={{ width: `${Math.min(100, pct)}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {!loading && !error && summary && tab === 'earnings' && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-accent/25 bg-accent/10 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs text-white/60">Available Balance</p>
                  <p className="mt-1 text-2xl font-bold tabular-nums text-white">
                    {formatGhsFromPesewas(payoutSummary.available_balance_pesewas)}
                  </p>
                  <p className="mt-1 text-[11px] text-white/55">
                    {formatGhsFromPesewas(summary.tips_net_pesewas)} net ({days}d)
                    {(summary.tips_net_usd_cents ?? 0) > 0 && ` + $${((summary.tips_net_usd_cents ?? 0) / 100).toFixed(2)} USD`}
                    {' · '}
                    {summary.tips_count} verified {summary.tips_count === 1 ? 'Dash' : 'Dashes'} · 90% share
                  </p>
                  {((payoutSummary.usd_net_cents ?? 0) > 0 || (summary.tips_net_usd_cents ?? 0) > 0) && (
                    <p className="mt-0.5 text-[11px] text-amber-200/85">
                      International Card Tips: ${((payoutSummary.usd_net_cents || summary.tips_net_usd_cents || 0) / 100).toFixed(2)} USD lifetime · MoMo payouts settle from GHS balance
                    </p>
                  )}
                  {(payoutSummary.pending_payout_pesewas > 0 || payoutSummary.paid_payout_pesewas > 0) && (
                    <p className="mt-0.5 text-[11px] text-white/45">
                      {payoutSummary.pending_payout_pesewas > 0 && `Pending: ${formatGhsFromPesewas(payoutSummary.pending_payout_pesewas)}`}
                      {payoutSummary.pending_payout_pesewas > 0 && payoutSummary.paid_payout_pesewas > 0 && ' · '}
                      {payoutSummary.paid_payout_pesewas > 0 && `Paid out: ${formatGhsFromPesewas(payoutSummary.paid_payout_pesewas)}`}
                    </p>
                  )}
                </div>
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent/20 text-accent">
                  <Gift className="h-5 w-5" />
                </div>
              </div>

              <div className="mt-3.5 border-t border-white/10 pt-3.5">
                {payoutSummary.has_active_request ? (
                  <p className="text-xs text-white/65">
                    You have a payout request in progress. We’ll notify you in your Inbox once it’s sent.
                  </p>
                ) : !hasSavedPayoutProfile ? (
                  <p className="text-xs text-white/55">
                    Save your MoMo details below to request a withdrawal (minimum {formatGhsFromPesewas(payoutSummary.min_payout_pesewas)}).
                  </p>
                ) : payoutSummary.available_balance_pesewas < payoutSummary.min_payout_pesewas ? (
                  <p className="text-xs text-white/55">
                    Minimum withdrawal is {formatGhsFromPesewas(payoutSummary.min_payout_pesewas)}.
                  </p>
                ) : (
                  <form onSubmit={(e) => void handleRequestPayout(e)} className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-white/45">
                        GHS
                      </span>
                      <input
                        type="number"
                        step="0.01"
                        min={(payoutSummary.min_payout_pesewas / 100).toFixed(2)}
                        max={(payoutSummary.available_balance_pesewas / 100).toFixed(2)}
                        value={withdrawAmountGhs}
                        onChange={(e) => setWithdrawAmountGhs(e.target.value)}
                        aria-label="Withdrawal amount in GHS"
                        placeholder="20.00"
                        required
                        className="w-full rounded-lg bg-black/40 py-2 pl-12 pr-3 text-sm font-semibold tabular-nums text-white placeholder-white/30 outline-none ring-1 ring-white/15 focus:ring-accent"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={requestingPayout}
                      className="flex shrink-0 items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
                    >
                      {requestingPayout && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Request Payout
                    </button>
                  </form>
                )}
              </div>
            </div>

            <form onSubmit={(e) => void handleSavePayout(e)} className="space-y-3 rounded-xl bg-surface-raised p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-semibold text-white">Accept Mobile Money Dashes</p>
                  <p className="text-[11px] text-white/45">Show the Dash tip button on your reels &amp; channel</p>
                </div>
                <input
                  type="checkbox"
                  checked={tipsEnabled}
                  onChange={(e) => setTipsEnabled(e.target.checked)}
                  aria-label="Accept Mobile Money Dashes"
                  className="h-4 w-4 accent-accent"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-white/60">MoMo Network</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['MTN', 'VODAFONE', 'AIRTELTIGO'] as const).map((net) => (
                    <button
                      key={net}
                      type="button"
                      onClick={() => setMomoNetwork(net)}
                      className={`rounded-lg py-2 text-xs font-semibold ${
                        momoNetwork === net ? 'bg-accent text-white' : 'bg-surface-elevated text-white/60'
                      }`}
                    >
                      {net === 'VODAFONE' ? 'Telecel' : net}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="payout-momo-number" className="mb-1 block text-xs text-white/60">
                  Mobile Money Number
                </label>
                <input
                  id="payout-momo-number"
                  type="tel"
                  value={momoNumber}
                  onChange={(e) => setMomoNumber(e.target.value)}
                  placeholder="024 123 4567"
                  required={tipsEnabled}
                  className="w-full rounded-lg bg-surface-elevated px-3 py-2.5 text-sm text-white placeholder-white/30 outline-none ring-1 ring-white/10 focus:ring-accent"
                />
              </div>

              <div>
                <label htmlFor="payout-account-name" className="mb-1 block text-xs text-white/60">
                  Registered Account Name
                </label>
                <input
                  id="payout-account-name"
                  type="text"
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                  placeholder="Kwame Mensah"
                  required={tipsEnabled}
                  className="w-full rounded-lg bg-surface-elevated px-3 py-2.5 text-sm text-white placeholder-white/30 outline-none ring-1 ring-white/10 focus:ring-accent"
                />
              </div>

              <button
                type="submit"
                disabled={savingPayout}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-accent py-2.5 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
              >
                {savingPayout && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save Payout Settings
              </button>
            </form>

            {payoutRequests.length > 0 && (
              <div>
                <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/45">
                  Payout History ({payoutRequests.length})
                </h2>
                <div className="space-y-2">
                  {payoutRequests.map((req) => (
                    <div key={req.id} className="rounded-xl bg-surface-raised p-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold tabular-nums text-white">
                            {formatGhsFromPesewas(req.amount_pesewas)}
                            <span className="ml-1.5 text-[10px] font-normal text-white/45">
                              to {req.momo_network === 'VODAFONE' ? 'Telecel' : req.momo_network} · {req.momo_number}
                            </span>
                          </p>
                          {req.paid_reference && (
                            <p className="mt-0.5 truncate text-[11px] text-white/55">Ref: {req.paid_reference}</p>
                          )}
                          {req.status === 'rejected' && req.admin_note && (
                            <p className="mt-0.5 text-[11px] text-error/90">{req.admin_note}</p>
                          )}
                        </div>
                        <div className="shrink-0 text-right">
                          <span className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${PAYOUT_STATUS_STYLE[req.status]}`}>
                            {PAYOUT_STATUS_LABEL[req.status]}
                          </span>
                          <span className="mt-0.5 block text-[10px] text-white/35">
                            {new Date(req.created_at).toLocaleDateString()}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/45">
                Recent Dashes ({receivedTips.length})
              </h2>
              {receivedTips.length === 0 ? (
                <div className="rounded-xl bg-surface-raised p-5 text-center text-xs text-white/45">
                  No Dashes received yet. Enable tipping above so fans can support your reels!
                </div>
              ) : (
                <div className="space-y-2">
                  {receivedTips.map((tip) => (
                    <div key={tip.id} className="flex items-center justify-between rounded-xl bg-surface-raised p-3">
                      <div className="min-w-0 pr-3">
                        <p className="text-xs font-semibold text-white">
                          {formatTipAmount(tip.net_amount_pesewas, tip.currency)} net
                          <span className="ml-1.5 text-[10px] font-normal text-white/40">
                            ({formatTipAmount(tip.gross_amount_pesewas, tip.currency)} gross)
                          </span>
                        </p>
                        {tip.message && <p className="mt-0.5 truncate text-[11px] text-white/60">“{tip.message}”</p>}
                      </div>
                      <span className="shrink-0 text-[10px] text-white/40">
                        {new Date(tip.created_at).toLocaleDateString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
