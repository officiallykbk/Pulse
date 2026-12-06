import { useEffect, useRef, useState } from 'react';
import { generateMoolreReference, initiateMoolreCharge, type MobileNetwork } from '@/services/moolre';
import { verifyPayment } from '@/services/payments';
import { generateReference, openCheckout, verifyPayment as verifyPaystack } from '@/services/paystack';
import { createStripeSession } from '@/services/stripe';

const PRO_PRICE_PESEWAS = 1000; // GHS 10.00/month
const PRO_PRICE_USD_CENTS = 99; // $0.99/month

interface UseProUpgradePaymentOptions {
  open: boolean;
  email: string;
  onSuccess: () => void;
}

/** Handles MoMo USSD charging, PIN verification polling, Paystack fallback, and Stripe card sessions. */
export function useProUpgradePayment({
  open,
  email,
  onSuccess,
}: UseProUpgradePaymentOptions) {
  const [tab, setTab] = useState<'momo' | 'card'>('momo');
  const [mobileNetwork, setMobileNetwork] = useState<MobileNetwork>('MTN');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [processing, setProcessing] = useState(false);
  const [waitingForPin, setWaitingForPin] = useState(false);
  const [pendingRef, setPendingRef] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestVersion = useRef(0);

  useEffect(() => {
    requestVersion.current += 1;
    if (!open) {
      setProcessing(false);
      setWaitingForPin(false);
      setPendingRef(null);
      setError(null);
    }
    return () => { requestVersion.current += 1; };
  }, [open]);

  // Poll verification if waiting for USSD MoMo PIN confirmation
  const handleCheckMomoStatus = async () => {
    if (!pendingRef) return;
    const version = requestVersion.current;
    setProcessing(true);
    setError(null);

    const result = await verifyPayment(pendingRef, 'moolre');
    if (version !== requestVersion.current) return;
    setProcessing(false);

    if (result.ok) {
      setWaitingForPin(false);
      onSuccess();
    } else {
      setError(result.error || 'Payment not detected yet. Please check your phone.');
    }
  };

  const handlePaystackFallback = async () => {
    const version = requestVersion.current;
    setProcessing(true);
    setError(null);
    try {
      const reference = generateReference();
      await openCheckout({
        email: email || 'subscriber@pulse.video',
        amount: PRO_PRICE_PESEWAS,
        currency: 'GHS',
        reference,
        callback: async (response) => {
          if (version !== requestVersion.current) return;
          if (response.status === 'success') {
            const result = await verifyPaystack(reference);
            if (version !== requestVersion.current) return;
            setProcessing(false);
            if (result.ok) {
              onSuccess();
            } else {
              setError(result.error);
            }
          } else {
            setProcessing(false);
            setError('Payment was not completed');
          }
        },
        onClose: () => {
          if (version !== requestVersion.current) return;
          setProcessing(false);
        },
      });
    } catch (err) {
      if (version !== requestVersion.current) return;
      setProcessing(false);
      setError(err instanceof Error ? err.message : 'Payment failed to start');
    }
  };

  const handleMoolreSubscribe = async (e: React.FormEvent) => {
    e.preventDefault();
    const version = requestVersion.current;
    if (!phoneNumber.trim()) {
      setError('Please enter your Mobile Money phone number');
      return;
    }

    setProcessing(true);
    setError(null);

    try {
      const reference = generateMoolreReference();
      await initiateMoolreCharge({
        phoneNumber: phoneNumber.trim(),
        network: mobileNetwork,
        amount: 10.00,
        email: email || 'subscriber@pulse.video',
        reference,
      });

      if (version !== requestVersion.current) return;
      setPendingRef(reference);
      setWaitingForPin(true);
    } catch (err) {
      if (version !== requestVersion.current) return;
      console.warn('Moolre direct prompt error, using fallback:', err);
      void handlePaystackFallback();
    } finally {
      if (version === requestVersion.current) setProcessing(false);
    }
  };

  const handleStripeSubscribe = async () => {
    const version = requestVersion.current;
    setProcessing(true);
    setError(null);
    try {
      const session = await createStripeSession({
        email: email || 'subscriber@pulse.video',
        amount: PRO_PRICE_USD_CENTS,
        currency: 'USD',
      });

      if (version !== requestVersion.current) return;
      if (session.url) {
        window.location.href = session.url;
      } else {
        setProcessing(false);
        setError('Card checkout is currently being initialized');
      }
    } catch (err) {
      if (version !== requestVersion.current) return;
      setProcessing(false);
      setError(err instanceof Error ? err.message : 'Card checkout unavailable');
    }
  };

  return {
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
  };
}
