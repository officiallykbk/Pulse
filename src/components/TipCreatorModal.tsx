import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CreditCard, Gift, Loader2, Smartphone, X } from 'lucide-react';
import { toast } from 'sonner';
import { useModalNavigation } from '@/hooks/useModalNavigation';
import { generateMoolreReference, initiateMoolreCharge, type MobileNetwork } from '@/services/moolre';
import { generateReference, openCheckout } from '@/services/paystack';
import { createStripeSession, generateStripeReference } from '@/services/stripe';
import { sessionService } from '@/services/session';

const TIP_PRESETS_GHS = [2, 5, 10, 20] as const;
const TIP_PRESETS_USD = [1, 2, 5, 10] as const;

type TipPaymentMethod = 'momo' | 'card';

interface TipCreatorModalProps {
  open: boolean;
  creatorId: string;
  creatorName: string;
  videoId?: string | null;
  onClose: () => void;
}

/** Mobile Money & Paystack modal allowing fans to send a verified Cedi "Dash" tip to a creator. */
export function TipCreatorModal({
  open,
  creatorId,
  creatorName,
  videoId,
  onClose,
}: TipCreatorModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const close = useModalNavigation(open, onClose, dialogRef);

  const [method, setMethod] = useState<TipPaymentMethod>('momo');
  const [amountGhs, setAmountGhs] = useState<number>(5);
  const [amountUsd, setAmountUsd] = useState<number>(2);
  const [network, setNetwork] = useState<MobileNetwork>('MTN');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [message, setMessage] = useState('');
  const [processing, setProcessing] = useState(false);
  const [pendingRef, setPendingRef] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setMethod('momo');
      setPendingRef(null);
      setError(null);
      setProcessing(false);
      setMessage('');
    }
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  const verifyTipOnServer = async (reference: string, provider: 'moolre' | 'paystack') => {
    const csrf = sessionService.getCsrfToken();
    const res = await fetch('/api/payments/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(csrf ? { 'x-csrf-token': csrf } : {}),
      },
      credentials: 'same-origin',
      body: JSON.stringify({
        action: 'verify',
        purpose: 'tip',
        provider,
        reference,
        creatorId,
        videoId: videoId || null,
        tipMessage: message.trim() || null,
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean; success?: boolean; error?: string };
    if (!res.ok || (!body.ok && !body.success)) {
      return { ok: false, error: body.error || 'Could not verify Dash yet' };
    }
    return { ok: true, error: null };
  };

  const handlePaystackFallback = async () => {
    setProcessing(true);
    setError(null);
    const email = sessionService.getSnapshot().user?.email || 'supporter@pulse.video';
    const reference = generateReference();
    try {
      await openCheckout({
        email,
        amount: amountGhs * 100,
        currency: 'GHS',
        reference,
        callback: async (response) => {
          if (response.status === 'success') {
            const result = await verifyTipOnServer(reference, 'paystack');
            setProcessing(false);
            if (result.ok) {
              toast.success(`Dashed GHS ${amountGhs} to @${creatorName}!`);
              void close();
            } else {
              setError(result.error);
            }
          } else {
            setProcessing(false);
            setError('Payment was not completed.');
          }
        },
        onClose: () => setProcessing(false),
      });
    } catch (err) {
      setProcessing(false);
      setError(err instanceof Error ? err.message : 'Checkout unavailable');
    }
  };

  const handleSendMomo = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalizedPhone = phoneNumber.trim().replace(/[\s-]/g, '');
    if (!normalizedPhone) {
      setError('Enter your Mobile Money number');
      return;
    }
    if (!/^(?:\+?233|0)\d{9}$/.test(normalizedPhone)) {
      setError('Enter a valid Ghana Mobile Money number (e.g. 024 123 4567)');
      return;
    }
    setProcessing(true);
    setError(null);
    const email = sessionService.getSnapshot().user?.email || 'supporter@pulse.video';
    const reference = generateMoolreReference();
    try {
      await initiateMoolreCharge({
        phoneNumber: normalizedPhone,
        network,
        amount: amountGhs,
        email,
        reference,
        purpose: 'tip',
        creatorId,
      });
      setPendingRef(reference);
      setProcessing(false);
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status && [400, 401, 403, 404].includes(status)) {
        setProcessing(false);
        setError(err instanceof Error ? err.message : 'Unable to send Dash');
        return;
      }
      void handlePaystackFallback();
    }
  };

  const handleSendCard = async (e: React.FormEvent) => {
    e.preventDefault();
    setProcessing(true);
    setError(null);
    const email = sessionService.getSnapshot().user?.email || 'supporter@pulse.video';
    try {
      const session = await createStripeSession({
        email,
        amount: amountUsd * 100,
        currency: 'USD',
        reference: generateStripeReference(),
        purpose: 'tip',
        creatorId,
        videoId: videoId || null,
        tipMessage: message.trim() || null,
      });
      window.location.assign(session.url);
    } catch (err) {
      setProcessing(false);
      setError(err instanceof Error ? err.message : 'Card checkout unavailable');
    }
  };

  const handleConfirmPin = async () => {
    if (!pendingRef) return;
    setProcessing(true);
    setError(null);
    const result = await verifyTipOnServer(pendingRef, 'moolre');
    setProcessing(false);
    if (result.ok) {
      toast.success(`Dashed GHS ${amountGhs} to @${creatorName}!`);
      setPendingRef(null);
      void close();
    } else {
      setError(result.error);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4" role="presentation">
      <button type="button" aria-label="Close Dash modal" onClick={() => !processing && close()} className="absolute inset-0 h-full w-full cursor-default" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tip-creator-title"
        className="relative z-10 w-full max-w-md rounded-t-2xl border border-white/10 bg-surface-raised p-5 text-white shadow-2xl sm:rounded-2xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/20 text-amber-300">
              <Gift className="h-4 w-4" />
            </div>
            <div>
              <h2 id="tip-creator-title" className="text-base font-bold text-white">
                Dash @{creatorName}
              </h2>
              <p className="text-[11px] text-white/45">90% goes directly to the creator</p>
            </div>
          </div>
          <button type="button" onClick={() => !processing && close()} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/60 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        {!pendingRef && (
          <div className="mb-4 grid grid-cols-2 rounded-xl bg-surface-elevated p-1">
            <button
              type="button"
              disabled={processing}
              onClick={() => {
                setMethod('momo');
                setError(null);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
                method === 'momo' ? 'bg-surface-raised text-white shadow-sm' : 'text-white/55 hover:text-white'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              MoMo
            </button>
            <button
              type="button"
              disabled={processing}
              onClick={() => {
                setMethod('card');
                setError(null);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
                method === 'card' ? 'bg-surface-raised text-white shadow-sm' : 'text-white/55 hover:text-white'
              }`}
            >
              <CreditCard className="h-3.5 w-3.5" />
              Card
            </button>
          </div>
        )}

        <div className="mb-4 grid grid-cols-4 gap-2">
          {method === 'momo'
            ? TIP_PRESETS_GHS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={processing || Boolean(pendingRef)}
                  onClick={() => setAmountGhs(preset)}
                  className={`rounded-xl py-2.5 text-xs font-bold transition ${
                    amountGhs === preset
                      ? 'border border-amber-400 bg-amber-500/20 text-amber-200'
                      : 'border border-white/10 bg-surface-elevated text-white/70 hover:text-white'
                  }`}
                >
                  GHS {preset}
                </button>
              ))
            : TIP_PRESETS_USD.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={processing}
                  onClick={() => setAmountUsd(preset)}
                  className={`rounded-xl py-2.5 text-xs font-bold transition ${
                    amountUsd === preset
                      ? 'border border-amber-400 bg-amber-500/20 text-amber-200'
                      : 'border border-white/10 bg-surface-elevated text-white/70 hover:text-white'
                  }`}
                >
                  ${preset}
                </button>
              ))}
        </div>

        {pendingRef ? (
          <div className="space-y-3 rounded-xl border border-accent/30 bg-accent/10 p-4 text-center">
            <p className="text-sm font-semibold text-white">Approve the MoMo prompt on your phone</p>
            <p className="text-xs text-white/65">Enter your Mobile Money PIN for GHS {amountGhs}.00, then tap confirm below.</p>
            {error && <p className="text-xs text-error">{error}</p>}
            <button
              type="button"
              disabled={processing}
              onClick={() => void handleConfirmPin()}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-accent py-3 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
            >
              {processing && <Loader2 className="h-4 w-4 animate-spin" />}
              Confirm Dash Sent
            </button>
          </div>
        ) : method === 'card' ? (
          <form onSubmit={(e) => void handleSendCard(e)} className="space-y-3">
            <input
              type="text"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={100}
              placeholder="Add a short note (optional)"
              className="w-full rounded-xl bg-surface-elevated px-3.5 py-2.5 text-sm text-white placeholder-white/30 outline-none ring-1 ring-white/10 focus:ring-accent"
            />

            <p className="text-[11px] text-white/45">
              Visa, Mastercard, and Apple Pay via Stripe Checkout.
            </p>

            {error && <p className="text-xs text-error">{error}</p>}

            <button
              type="submit"
              disabled={processing}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-amber-500 py-3 text-sm font-bold text-black transition hover:bg-amber-400 disabled:opacity-50"
            >
              {processing && <Loader2 className="h-4 w-4 animate-spin" />}
              Dash ${amountUsd}.00 via Card
            </button>
          </form>
        ) : (
          <form onSubmit={(e) => void handleSendMomo(e)} className="space-y-3">
            <div className="grid grid-cols-3 gap-1.5">
              {(['MTN', 'VODAFONE', 'AIRTELTIGO'] as const).map((net) => (
                <button
                  key={net}
                  type="button"
                  onClick={() => setNetwork(net)}
                  className={`rounded-lg py-2 text-xs font-semibold ${
                    network === net ? 'bg-accent text-white' : 'bg-surface-elevated text-white/60'
                  }`}
                >
                  {net === 'VODAFONE' ? 'Telecel' : net}
                </button>
              ))}
            </div>

            <input
              type="tel"
              value={phoneNumber}
              onChange={(e) => setPhoneNumber(e.target.value)}
              placeholder="MoMo number (e.g. 024 123 4567)"
              required
              className="w-full rounded-xl bg-surface-elevated px-3.5 py-2.5 text-sm text-white placeholder-white/30 outline-none ring-1 ring-white/10 focus:ring-accent"
            />

            <input
              type="text"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={100}
              placeholder="Add a short note (optional)"
              className="w-full rounded-xl bg-surface-elevated px-3.5 py-2.5 text-sm text-white placeholder-white/30 outline-none ring-1 ring-white/10 focus:ring-accent"
            />

            {error && <p className="text-xs text-error">{error}</p>}

            <button
              type="submit"
              disabled={processing}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-amber-500 py-3 text-sm font-bold text-black transition hover:bg-amber-400 disabled:opacity-50"
            >
              {processing && <Loader2 className="h-4 w-4 animate-spin" />}
              Dash GHS {amountGhs}.00 via MoMo
            </button>
          </form>
        )}
      </div>
    </div>,
    document.body
  );
}
