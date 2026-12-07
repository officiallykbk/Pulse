import { useState } from 'react';
import { CheckCircle2, Clock, Loader2, RefreshCw, Wallet, XCircle } from 'lucide-react';
import type { CreatorPayoutRequest, CreatorPayoutStatus } from '@/types';

export type PayoutStatusFilter = 'all' | CreatorPayoutStatus;

interface AdminPayoutsTabProps {
  payouts: CreatorPayoutRequest[];
  loading: boolean;
  statusFilter: PayoutStatusFilter;
  processingId: string | null;
  onStatusFilterChange: (status: PayoutStatusFilter) => void;
  onRefresh: () => void;
  onMarkProcessing: (requestId: string) => void;
  onMarkPaid: (requestId: string, paidReference: string) => Promise<boolean>;
  onReject: (requestId: string, reason: string) => Promise<boolean>;
}

const STATUS_STYLE: Record<CreatorPayoutStatus, string> = {
  pending: 'bg-amber-500/15 text-amber-300',
  processing: 'bg-accent/15 text-accent',
  paid: 'bg-success/15 text-success',
  rejected: 'bg-error/15 text-error',
};

const FILTER_OPTIONS: { value: PayoutStatusFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'processing', label: 'Processing' },
  { value: 'paid', label: 'Paid' },
  { value: 'rejected', label: 'Declined' },
];

function formatGhs(pesewas: number): string {
  return `GHS ${(pesewas / 100).toFixed(2)}`;
}

export function AdminPayoutsTab({
  payouts,
  loading,
  statusFilter,
  processingId,
  onStatusFilterChange,
  onRefresh,
  onMarkProcessing,
  onMarkPaid,
  onReject,
}: AdminPayoutsTabProps) {
  const [activeAction, setActiveAction] = useState<{ id: string; mode: 'paid' | 'rejected' } | null>(null);
  const [inputValue, setInputValue] = useState('');

  const handleConfirm = async (requestId: string, mode: 'paid' | 'rejected') => {
    const ok = mode === 'paid'
      ? await onMarkPaid(requestId, inputValue)
      : await onReject(requestId, inputValue);
    if (ok) {
      setActiveAction(null);
      setInputValue('');
    }
  };

  return (
    <div className="mt-6 space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-bold text-white">Creator Payouts</h2>
          <p className="mt-0.5 text-[11px] text-white/40">Pending Mobile Money withdrawals appear first.</p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="flex items-center gap-1.5 rounded-lg bg-surface-raised px-3 py-2 text-xs text-white/70 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {FILTER_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => onStatusFilterChange(opt.value)}
            className={`shrink-0 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
              statusFilter === opt.value
                ? 'bg-accent text-white'
                : 'bg-surface-raised text-white/55 hover:text-white'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex h-32 items-center justify-center rounded-2xl bg-surface-raised">
          <Loader2 className="h-5 w-5 animate-spin text-white/40" />
        </div>
      ) : payouts.length === 0 ? (
        <div className="rounded-2xl border border-white/5 bg-surface-raised p-8 text-center">
          <Wallet className="mx-auto h-8 w-8 text-white/25" />
          <p className="mt-2 text-sm font-semibold text-white">No payout requests</p>
          <p className="mt-1 text-xs text-white/40">Creator withdrawal requests will appear here.</p>
        </div>
      ) : (
        payouts.map((req) => {
          const busy = processingId === req.id;
          const isEditingThis = activeAction?.id === req.id;
          const creatorName = req.creator?.display_name?.trim() || `Creator ${req.creator_id.slice(0, 6)}`;
          const networkLabel = req.momo_network === 'VODAFONE' ? 'Telecel' : req.momo_network;

          return (
            <article key={req.id} className="rounded-xl border border-white/[0.07] bg-surface-raised p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${STATUS_STYLE[req.status]}`}>
                      {req.status}
                    </span>
                    <span className="text-xs font-semibold text-white">{creatorName}</span>
                  </div>
                  <p className="mt-1.5 text-lg font-bold tabular-nums text-white">
                    {formatGhs(req.amount_pesewas)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-white/55">
                    {networkLabel} · {req.momo_number} · {req.account_name}
                  </p>
                </div>
                <time className="shrink-0 text-[10px] text-white/35" dateTime={req.created_at}>
                  {new Date(req.created_at).toLocaleDateString()}
                </time>
              </div>

              {req.paid_reference && (
                <p className="mt-2.5 rounded-lg bg-black/30 px-3 py-2 text-xs text-white/65">
                  MoMo Ref: <span className="font-mono text-white/90">{req.paid_reference}</span>
                </p>
              )}

              {req.admin_note && (
                <p className="mt-2.5 rounded-lg bg-black/30 px-3 py-2 text-xs text-white/65">
                  Note: {req.admin_note}
                </p>
              )}

              {(req.status === 'pending' || req.status === 'processing') && (
                <div className="mt-3 border-t border-white/[0.06] pt-3">
                  {isEditingThis ? (
                    <div className="space-y-2">
                      <input
                        type="text"
                        value={inputValue}
                        onChange={(e) => setInputValue(e.target.value)}
                        placeholder={
                          activeAction.mode === 'paid'
                            ? 'Enter MoMo transaction reference (e.g. TXN-123456)'
                            : 'Reason for declining (shown to creator)'
                        }
                        className="w-full rounded-lg bg-black/40 px-3 py-2 text-xs text-white placeholder-white/30 outline-none ring-1 ring-white/10 focus:ring-accent"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setActiveAction(null);
                            setInputValue('');
                          }}
                          className="rounded-lg bg-white/[0.06] px-3 py-1.5 text-[11px] font-semibold text-white/60 hover:text-white"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={busy || !inputValue.trim()}
                          onClick={() => void handleConfirm(req.id, activeAction.mode)}
                          className={`flex items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-semibold disabled:opacity-40 ${
                            activeAction.mode === 'paid'
                              ? 'bg-success/20 text-success'
                              : 'bg-error/20 text-error'
                          }`}
                        >
                          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                          {activeAction.mode === 'paid' ? 'Confirm Paid' : 'Confirm Decline'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap justify-end gap-2">
                      {req.status === 'pending' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onMarkProcessing(req.id)}
                          className="flex items-center gap-1 rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-[11px] font-semibold text-white/70 hover:text-white disabled:opacity-40"
                        >
                          <Clock className="h-3.5 w-3.5" />
                          Processing
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setActiveAction({ id: req.id, mode: 'rejected' });
                          setInputValue('');
                        }}
                        className="flex items-center gap-1 rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-[11px] font-semibold text-white/60 hover:text-error disabled:opacity-40"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Decline
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setActiveAction({ id: req.id, mode: 'paid' });
                          setInputValue('');
                        }}
                        className="flex items-center gap-1 rounded-lg bg-success/15 px-2.5 py-1.5 text-[11px] font-semibold text-success disabled:opacity-40"
                      >
                        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                        Mark Paid
                      </button>
                    </div>
                  )}
                </div>
              )}
            </article>
          );
        })
      )}
    </div>
  );
}
