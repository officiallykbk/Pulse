import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { verifyPayment, type PaymentProvider } from '@/services/payments';
import { sessionService } from '@/services/session';

/**
 * Completes server-side payment verification when returning from hosted redirects
 * (e.g. Stripe Checkout `?payment=success&provider=stripe&session_id=cs_...`).
 */
export function usePaymentReturn(authReady: boolean, onVerified?: () => void) {
  const handledRef = useRef(false);

  useEffect(() => {
    if (!authReady || handledRef.current || typeof window === 'undefined') return;

    const url = new URL(window.location.href);
    const paymentStatus = url.searchParams.get('payment');
    if (!paymentStatus) return;

    const sessionId = url.searchParams.get('session_id')?.trim();
    const ref = url.searchParams.get('ref')?.trim();
    const rawProvider = url.searchParams.get('provider')?.trim().toLowerCase();
    const rawPurpose = url.searchParams.get('purpose')?.trim().toLowerCase();
    const purpose = rawPurpose === 'tip' ? 'tip' : undefined;

    // Clean payment query params from address bar immediately so refreshes stay idempotent
    url.searchParams.delete('payment');
    url.searchParams.delete('provider');
    url.searchParams.delete('purpose');
    url.searchParams.delete('session_id');
    url.searchParams.delete('ref');
    const cleanPath = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(window.history.state, '', cleanPath);
    handledRef.current = true;

    if (paymentStatus === 'cancelled') {
      toast('Card checkout cancelled.');
      return;
    }

    if (paymentStatus !== 'success') return;

    const reference = sessionId || ref;
    if (!reference) {
      toast.error('Missing payment session reference.');
      return;
    }

    const provider: PaymentProvider =
      rawProvider === 'moolre' || rawProvider === 'paystack' || rawProvider === 'stripe'
        ? rawProvider
        : sessionId || reference.startsWith('cs_')
        ? 'stripe'
        : 'paystack';

    void (async () => {
      const result = purpose
        ? await verifyPayment(reference, provider, { purpose })
        : await verifyPayment(reference, provider);
      if (result.ok) {
        if (result.purpose === 'tip' || purpose === 'tip') {
          toast.success('Dash sent! Thank you for supporting this creator.');
        } else {
          await sessionService.refresh?.();
          toast.success('Pulse Pro activated! Enjoy ad-free watching.');
        }
        onVerified?.();
      } else {
        toast.error(result.error || 'Could not verify card payment.');
      }
    })();
  }, [authReady, onVerified]);
}
