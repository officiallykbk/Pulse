import { Check, CreditCard, Crown, Smartphone, X } from 'lucide-react';
import type { UserTier } from '@/types';
import { CardPaymentForm } from './upgrade/CardPaymentForm';
import { MomoPaymentForm } from './upgrade/MomoPaymentForm';
import { MomoWaitingPin } from './upgrade/MomoWaitingPin';
import { useProUpgradePayment } from './upgrade/useProUpgradePayment';
import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { useModalNavigation } from '@/hooks/useModalNavigation';

interface ProUpgradeModalProps {
  open: boolean;
  email: string;
  tier: UserTier;
  onClose: () => void;
  onSuccess: () => void;
}

const PRO_BENEFITS = [
  'Ad-free viewing experience',
  'Unlimited video streaming',
  'Priority video loading',
  'Support content creators',
];

/** Modal presenting Pro subscription benefits and Mobile Money / Card payment flows. */
export function ProUpgradeModal({
  open,
  email,
  tier,
  onClose: onDismiss,
  onSuccess,
}: ProUpgradeModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onClose = useModalNavigation(open, onDismiss, dialogRef);
  const {
    tab,
    setTab,
    mobileNetwork,
    setMobileNetwork,
    phoneNumber,
    setPhoneNumber,
    processing,
    waitingForPin,
    setWaitingForPin,
    error,
    handleCheckMomoStatus,
    handleMoolreSubscribe,
    handlePaystackFallback,
    handleStripeSubscribe,
  } = useProUpgradePayment({ open, email, onSuccess: () => { void onClose().then(onSuccess); } });

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="upgrade-title" className="relative mx-4 max-h-[90dvh] w-full max-w-sm overflow-y-auto overscroll-y-contain rounded-card bg-surface-raised p-6">
        <button
          onClick={onClose}
          aria-label="Close upgrade"
          className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/60 transition-colors hover:bg-white/20"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-accent/20">
            <Crown className="h-6 w-6 text-accent" />
          </div>
          <div>
            <h2 id="upgrade-title" className="text-xl font-bold text-white">Go Pro</h2>
            <p className="text-sm text-white/50">GHS 10.00 / month</p>
          </div>
        </div>

        <ul className="mb-5 space-y-2.5">
          {PRO_BENEFITS.map((benefit) => (
            <li key={benefit} className="flex items-center gap-3 text-xs text-white/80">
              <div className="flex h-4 w-4 items-center justify-center rounded-full bg-success/20">
                <Check className="h-3 w-3 text-success" />
              </div>
              {benefit}
            </li>
          ))}
        </ul>

        {/* Payment Method Tabs */}
        {!waitingForPin && (
          <div className="mb-4 flex rounded-xl bg-surface-elevated p-1">
            <button
              type="button"
              onClick={() => setTab('momo')}
              className={`flex flex-1 items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold transition-colors ${
                tab === 'momo' ? 'bg-accent text-white shadow-sm' : 'text-white/60 hover:text-white'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              Mobile Money
            </button>
            <button
              type="button"
              onClick={() => setTab('card')}
              className={`flex flex-1 items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold transition-colors ${
                tab === 'card' ? 'bg-accent text-white shadow-sm' : 'text-white/60 hover:text-white'
              }`}
            >
              <CreditCard className="h-3.5 w-3.5" />
              Card (Global)
            </button>
          </div>
        )}

        {error && (
          <p className="mb-3 rounded-lg bg-error/15 px-3 py-2 text-xs text-error">{error}</p>
        )}

        {waitingForPin ? (
          <MomoWaitingPin
            phoneNumber={phoneNumber}
            processing={processing}
            onCheckStatus={() => void handleCheckMomoStatus()}
            onCancel={() => setWaitingForPin(false)}
          />
        ) : tab === 'momo' ? (
          <MomoPaymentForm
            mobileNetwork={mobileNetwork}
            phoneNumber={phoneNumber}
            processing={processing}
            onNetworkChange={setMobileNetwork}
            onPhoneNumberChange={setPhoneNumber}
            onSubmit={(e) => void handleMoolreSubscribe(e)}
            onPaystackFallback={() => void handlePaystackFallback()}
          />
        ) : (
          <CardPaymentForm
            processing={processing}
            onStripeSubscribe={() => void handleStripeSubscribe()}
          />
        )}

        {tier === 'anonymous' && (
          <p className="mt-3 text-center text-xs text-white/40">
            You'll need to register first — sign in is free
          </p>
        )}
      </div>
    </div>, document.body
  );
}
