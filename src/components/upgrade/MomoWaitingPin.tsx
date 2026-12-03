import { Smartphone } from 'lucide-react';

interface MomoWaitingPinProps {
  phoneNumber: string;
  processing: boolean;
  onCheckStatus: () => void;
  onCancel: () => void;
}

/** Prompt asking user to enter USSD PIN on their mobile device and verify payment status. */
export function MomoWaitingPin({
  phoneNumber,
  processing,
  onCheckStatus,
  onCancel,
}: MomoWaitingPinProps) {
  return (
    <div className="space-y-4 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-accent/15 text-accent animate-pulse">
        <Smartphone className="h-7 w-7" />
      </div>
      <div>
        <p className="font-semibold text-white">Check Your Phone!</p>
        <p className="mt-1 text-xs leading-relaxed text-white/60">
          A USSD prompt has been sent to <span className="font-medium text-white">{phoneNumber}</span>.
          Please enter your Mobile Money PIN to authorize GHS 10.00.
        </p>
      </div>
      <button
        onClick={onCheckStatus}
        disabled={processing}
        className="w-full rounded-full bg-accent py-3 font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
      >
        {processing ? 'Verifying payment...' : "I've Entered My PIN"}
      </button>
      <button
        type="button"
        onClick={onCancel}
        className="text-xs text-white/40 hover:text-white"
      >
        Use different payment method
      </button>
    </div>
  );
}
