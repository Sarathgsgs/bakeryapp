import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, CreditCard, Smartphone } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatInr, type OrderDTO, type UpiMethod } from '../shared/types.ts';

export interface ActivePaymentSession {
  order: OrderDTO;
  razorpayOrderId: string;
  razorpayKeyId?: string;
  amount: number;
  fullTotal: number;
  paymentMode: 'advance' | 'full';
  mode?: string;
}

const UPI_APPS: Array<{ id: UpiMethod; name: string; sub: string }> = [
  { id: 'upi_gpay', name: 'Google Pay', sub: 'Instant UPI intent' },
  { id: 'upi_phonepe', name: 'PhonePe', sub: 'UPI & wallet' },
  { id: 'upi_paytm', name: 'Paytm UPI', sub: 'UPI intent' },
  { id: 'upi_bhim', name: 'BHIM / Any UPI', sub: 'Bank UPI app' },
  { id: 'card', name: 'Card / Netbanking', sub: 'Fallback checkout' },
];

interface PaymentCheckoutModalProps {
  session: ActivePaymentSession;
  onSuccess: (order: OrderDTO) => void;
  onPayLater: (order: OrderDTO) => void;
}

export const PaymentCheckoutModal: React.FC<PaymentCheckoutModalProps> = ({
  session,
  onSuccess,
  onPayLater,
}) => {
  const [selectedUpi, setSelectedUpi] = useState<UpiMethod>('upi_gpay');
  const [verifying, setVerifying] = useState(false);
  const [failureMsg, setFailureMsg] = useState<string | null>(null);

  const handleConfirmTestPayment = async (simulateFail = false) => {
    setVerifying(true);
    setFailureMsg(null);
    try {
      const res = await authFetch('/api/payments/verify', {
        method: 'POST',
        body: JSON.stringify({
          orderId: session.order.id,
          razorpayOrderId: session.razorpayOrderId,
          method: selectedUpi,
          paymentMode: session.paymentMode,
          simulateFail,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFailureMsg(data.error || 'Payment failed. Please retry.');
        return;
      }
      onSuccess(data.order);
    } catch (err) {
      setFailureMsg(err instanceof Error ? err.message : 'Payment verification failed.');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-neutral-900 border border-[#E7E2DC] dark:border-neutral-800 p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-[#6B6560] dark:text-neutral-400 font-mono-num">
              Order {session.order.orderNo}
            </p>
            <h3 className="font-display text-xl font-semibold text-[#1C1917] dark:text-neutral-100 mt-0.5">
              UPI Advance Checkout
            </h3>
          </div>
          <div className="text-right">
            <p className="text-[11px] text-[#6B6560] dark:text-neutral-400">Pay now</p>
            <p className="text-xl font-bold font-mono-num" style={{ color: 'var(--brand-accent)' }}>
              {formatInr(session.amount)}
            </p>
          </div>
        </div>

        <div className="mt-3 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-[11px] font-medium text-amber-800 dark:text-amber-300">
          Test Payment Mode — No real money is charged (Razorpay keys not configured).
        </div>

        {failureMsg && (
          <div className="mt-4 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{failureMsg}</span>
          </div>
        )}

        <div className="mt-5 space-y-2">
          <p className="text-xs font-semibold text-[#57524E] dark:text-neutral-400">
            Choose UPI App or Card
          </p>
          {UPI_APPS.map((appItem) => {
            const active = selectedUpi === appItem.id;
            return (
              <button
                key={appItem.id}
                type="button"
                onClick={() => setSelectedUpi(appItem.id)}
                className={`w-full min-h-[52px] px-3.5 py-2.5 rounded-xl border flex items-center justify-between transition-colors cursor-pointer ${
                  active
                    ? 'border-[var(--brand-accent)] bg-[var(--brand-accent-soft)]'
                    : 'border-[#E7E2DC] dark:border-neutral-700'
                }`}
              >
                <div className="flex items-center gap-3 text-left">
                  {appItem.id === 'card' ? (
                    <CreditCard className="h-4 w-4 text-[#57524E] dark:text-neutral-300" />
                  ) : (
                    <Smartphone className="h-4 w-4" style={{ color: 'var(--brand-accent)' }} />
                  )}
                  <div>
                    <p className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100">
                      {appItem.name}
                    </p>
                    <p className="text-[11px] text-[#6B6560] dark:text-neutral-400">
                      {appItem.sub}
                    </p>
                  </div>
                </div>
                {active && <CheckCircle2 className="h-4 w-4" style={{ color: 'var(--brand-accent)' }} />}
              </button>
            );
          })}
        </div>

        <div className="mt-5 space-y-2.5">
          <button
            type="button"
            disabled={verifying}
            onClick={() => handleConfirmTestPayment(false)}
            className="w-full min-h-[48px] rounded-xl text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60 cursor-pointer"
            style={{ backgroundColor: 'var(--brand-accent)' }}
          >
            {verifying
              ? 'Verifying UPI payment signature…'
              : `Confirm & Pay ${formatInr(session.amount)}`}
          </button>
          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              disabled={verifying}
              onClick={() => handleConfirmTestPayment(true)}
              className="text-xs text-[#6B6560] hover:text-red-600 cursor-pointer"
            >
              Simulate payment failure
            </button>
            <button
              type="button"
              disabled={verifying}
              onClick={() => onPayLater(session.order)}
              className="text-xs font-medium text-[#6B6560] hover:text-[#1C1917] dark:hover:text-neutral-200 cursor-pointer"
            >
              Pay later
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

