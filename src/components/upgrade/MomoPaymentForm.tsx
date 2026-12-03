import type { MobileNetwork } from '@/services/moolre';

interface MomoPaymentFormProps {
  mobileNetwork: MobileNetwork;
  phoneNumber: string;
  processing: boolean;
  onNetworkChange: (network: MobileNetwork) => void;
  onPhoneNumberChange: (phone: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onPaystackFallback: () => void;
}

const NETWORKS: { value: MobileNetwork; label: string }[] = [
  { value: 'MTN', label: 'MTN' },
  { value: 'VODAFONE', label: 'Telecel' },
  { value: 'AIRTELTIGO', label: 'AT' },
];

/** Form for initiating Mobile Money subscription payment via USSD or Paystack fallback. */
export function MomoPaymentForm({
  mobileNetwork,
  phoneNumber,
  processing,
  onNetworkChange,
  onPhoneNumberChange,
  onSubmit,
  onPaystackFallback,
}: MomoPaymentFormProps) {
  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <div>
        <label className="mb-1 block text-xs font-medium text-white/70">Select Network</label>
        <div className="grid grid-cols-3 gap-2">
          {NETWORKS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              onClick={() => onNetworkChange(value)}
              className={`rounded-lg py-2 text-xs font-bold transition-colors ${
                mobileNetwork === value
                  ? 'bg-white/20 text-white ring-1 ring-accent'
                  : 'bg-surface-elevated text-white/50 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label className="mb-1 block text-xs font-medium text-white/70">Mobile Money Number</label>
        <input
          type="tel"
          value={phoneNumber}
          onChange={(e) => onPhoneNumberChange(e.target.value)}
          placeholder="024 XXX XXXX"
          required
          className="w-full rounded-lg bg-surface-elevated px-3 py-2.5 text-sm text-white placeholder-white/30 outline-none ring-1 ring-white/10 focus:ring-accent"
        />
      </div>

      <button
        type="submit"
        disabled={processing}
        className="w-full rounded-full bg-accent py-3.5 font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
      >
        {processing ? 'Connecting...' : 'Pay GHS 10.00 with MoMo'}
      </button>

      <button
        type="button"
        onClick={onPaystackFallback}
        disabled={processing}
        className="w-full text-center text-xs text-white/40 hover:text-white/80"
      >
        Or pay via Paystack checkout popup
      </button>
    </form>
  );
}
