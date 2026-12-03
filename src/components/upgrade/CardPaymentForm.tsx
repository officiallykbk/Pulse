interface CardPaymentFormProps {
  processing: boolean;
  onStripeSubscribe: () => void;
}

/** Card payment options directing users to Stripe checkout. */
export function CardPaymentForm({
  processing,
  onStripeSubscribe,
}: CardPaymentFormProps) {
  return (
    <div className="space-y-4">
      <p className="text-xs leading-relaxed text-white/60">
        Pay securely using Visa, Mastercard, American Express, or Apple Pay through our global Stripe gateway.
      </p>
      <button
        onClick={onStripeSubscribe}
        disabled={processing}
        className="w-full rounded-full bg-accent py-3.5 font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
      >
        {processing ? 'Opening Stripe...' : 'Pay with Card ($0.99 / mo)'}
      </button>
    </div>
  );
}
