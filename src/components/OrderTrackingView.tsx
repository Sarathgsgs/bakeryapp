import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  MapPin,
  Package,
  Printer,
  RotateCcw,
  Star,
  Store,
  XCircle,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { runRazorpayLiveCheckout } from '../lib/razorpayCheckout.ts';
import {
  formatInr,
  ORDER_TIMELINE_STEPS,
  type OrderDTO,
  type StoreConfigDTO,
  type UserProfileDTO,
} from '../shared/types.ts';
import { CakeImage } from './CakeImage.tsx';
import { PaymentCheckoutModal, type ActivePaymentSession } from './PaymentCheckoutModal.tsx';

interface OrderTrackingViewProps {
  orders: OrderDTO[];
  selectedOrderId: number | null;
  storeConfig: StoreConfigDTO;
  user: UserProfileDTO | null;
  onSelectOrder: (id: number) => void;
  onSignIn: () => Promise<void>;
  onReorder: (order: OrderDTO) => void;
  onOrderUpdated: (order: OrderDTO) => void;
  onBrowseMenu: () => void;
}

const STATUS_INDEX = new Map(ORDER_TIMELINE_STEPS.map((s, idx) => [s.key, idx]));

export const OrderTrackingView: React.FC<OrderTrackingViewProps> = ({
  orders,
  selectedOrderId,
  storeConfig,
  user,
  onSelectOrder,
  onSignIn,
  onReorder,
  onOrderUpdated,
  onBrowseMenu,
}) => {
  const [cancellingId, setCancellingId] = useState<number | null>(null);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [retryingPayment, setRetryingPayment] = useState(false);
  const [retrySession, setRetrySession] = useState<ActivePaymentSession | null>(null);

  const activeOrder = useMemo(() => {
    if (orders.length === 0) return null;
    return orders.find((o) => o.id === selectedOrderId) ?? orders[0];
  }, [orders, selectedOrderId]);

  const handleCancelOrder = async (order: OrderDTO) => {
    setCancellingId(order.id);
    setFeedbackMsg(null);
    try {
      const res = await authFetch(`/api/orders/${order.id}/cancel`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setFeedbackMsg(data.error || 'Could not cancel order.');
        return;
      }
      onOrderUpdated(data.order);
      setFeedbackMsg('Order cancelled. Any paid UPI advance has been marked for refund.');
    } catch {
      setFeedbackMsg('Unable to cancel order right now.');
    } finally {
      setCancellingId(null);
    }
  };

  const handleSubmitReview = async (order: OrderDTO) => {
    setSubmittingReview(true);
    setFeedbackMsg(null);
    try {
      const res = await authFetch('/api/reviews', {
        method: 'POST',
        body: JSON.stringify({
          orderId: order.id,
          rating: reviewRating,
          comment: reviewComment.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedbackMsg(data.error || 'Could not save review.');
        return;
      }
      onOrderUpdated({ ...order, review: data.review });
      setReviewComment('');
      setFeedbackMsg('Thank you for reviewing your cake!');
    } catch {
      setFeedbackMsg('Unable to submit review right now.');
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleRetryPayment = async (order: OrderDTO, paymentMode: 'advance' | 'full') => {
    setRetryingPayment(true);
    setFeedbackMsg(null);
    try {
      const res = await authFetch(`/api/orders/${order.id}/retry-payment`, {
        method: 'POST',
        body: JSON.stringify({ paymentMode }),
      });
      const data = await res.json();
      if (!res.ok || !data.paymentSession) {
        setFeedbackMsg(data.error || 'Could not start payment retry.');
        return;
      }

      if (
        data.paymentSession.mode === 'live_config' &&
        data.paymentSession.razorpayKeyId
      ) {
        const verifiedOrder = await runRazorpayLiveCheckout({
          keyId: data.paymentSession.razorpayKeyId,
          order: data.order,
          razorpayOrderId: data.paymentSession.razorpayOrderId,
          amountInr: data.paymentSession.amount,
          paymentMode,
          storeName: storeConfig.storeName,
          accentColor: storeConfig.accentColor,
          customerEmail: user?.email,
        });
        onOrderUpdated(verifiedOrder);
        setFeedbackMsg('UPI payment verified! Bakery kitchen has been notified.');
        return;
      }

      setRetrySession({
        order: data.order,
        razorpayOrderId: data.paymentSession.razorpayOrderId,
        razorpayKeyId: data.paymentSession.razorpayKeyId,
        amount: data.paymentSession.amount,
        fullTotal: data.paymentSession.fullTotal,
        paymentMode,
        mode: data.paymentSession.mode,
      });
    } catch (err) {
      setFeedbackMsg(err instanceof Error ? err.message : 'Unable to complete payment.');
    } finally {
      setRetryingPayment(false);
    }
  };

  if (!user) {
    return (
      <div className="max-w-lg mx-auto py-16 px-4 text-center">
        <div className="h-16 w-16 rounded-2xl bg-[#F3EFEA] dark:bg-neutral-800 flex items-center justify-center mx-auto mb-4 text-[#8B837C]">
          <Package className="h-7 w-7" />
        </div>
        <h2 className="font-display text-2xl font-semibold text-[#1C1917] dark:text-neutral-100">
          Track your cake in real time
        </h2>
        <p className="mt-2 text-sm text-[#6B6560] dark:text-neutral-400">
          Sign in to watch every baking stage live — from oven to frosting to doorstep delivery — and access past invoices.
        </p>
        <button
          type="button"
          onClick={onSignIn}
          className="mt-6 min-h-[46px] px-6 rounded-xl text-sm font-semibold text-white cursor-pointer"
          style={{ backgroundColor: 'var(--brand-accent)' }}
        >
          Sign in with Google
        </button>
      </div>
    );
  }

  if (orders.length === 0 || !activeOrder) {
    return (
      <div className="max-w-lg mx-auto py-16 px-4 text-center">
        <div className="h-16 w-16 rounded-2xl bg-[#F3EFEA] dark:bg-neutral-800 flex items-center justify-center mx-auto mb-4 text-[#8B837C]">
          <Package className="h-7 w-7" />
        </div>
        <h2 className="font-display text-2xl font-semibold text-[#1C1917] dark:text-neutral-100">
          No cake orders yet
        </h2>
        <p className="mt-2 text-sm text-[#6B6560] dark:text-neutral-400">
          Once you place an order, live kitchen updates from {storeConfig.storeName} appear here instantly.
        </p>
        <button
          type="button"
          onClick={onBrowseMenu}
          className="mt-6 min-h-[46px] px-6 rounded-xl text-sm font-semibold text-white cursor-pointer"
          style={{ backgroundColor: 'var(--brand-accent)' }}
        >
          Browse Cakes
        </button>
      </div>
    );
  }

  const currentStepIdx = STATUS_INDEX.get(activeOrder.status) ?? 0;
  const isCancelled = activeOrder.status === 'cancelled';

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 pb-28 md:pb-12">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1C1917] dark:text-neutral-100">
            Live Order Tracking
          </h1>
          <p className="text-sm text-[#6B6560] dark:text-neutral-400 mt-1">
            Status updates sync automatically from the bakery kitchen
          </p>
        </div>
      </div>

      {feedbackMsg && (
        <div className="mb-5 rounded-xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 px-4 py-3 text-sm text-[#1C1917] dark:text-neutral-100">
          {feedbackMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Order History Sidebar */}
        <div className="lg:col-span-4 space-y-2.5">
          <p className="text-xs font-semibold text-[#6B6560] dark:text-neutral-400 px-1">
            Your Orders ({orders.length})
          </p>
          {orders.map((order) => {
            const active = order.id === activeOrder.id;
            const stepMeta = ORDER_TIMELINE_STEPS.find((s) => s.key === order.status);
            return (
              <button
                key={order.id}
                type="button"
                onClick={() => onSelectOrder(order.id)}
                className={`w-full text-left p-4 rounded-2xl border transition-all cursor-pointer ${
                  active
                    ? 'border-[var(--brand-accent)] bg-white dark:bg-neutral-900 shadow-xs'
                    : 'border-[#E7E2DC] dark:border-neutral-800 bg-white/70 dark:bg-neutral-900/60 hover:bg-white dark:hover:bg-neutral-900'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-num text-xs font-semibold text-[#1C1917] dark:text-neutral-100">
                    {order.orderNo}
                  </span>
                  <span className="text-xs font-semibold font-mono-num text-[#1C1917] dark:text-neutral-100">
                    {formatInr(order.total)}
                  </span>
                </div>
                <p className="text-sm font-medium text-[#1C1917] dark:text-neutral-100 mt-1 truncate">
                  {order.itemsSnapshot.map((i) => `${i.name} (${i.variantLabel})`).join(', ')}
                </p>
                <div className="mt-2 flex items-center justify-between text-xs text-[#6B6560] dark:text-neutral-400">
                  <span>{order.status === 'cancelled' ? 'Cancelled' : stepMeta?.label ?? order.status}</span>
                  <span>{order.deliveryDate}</span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Selected Order Live Timeline + Receipt */}
        <div className="lg:col-span-8 space-y-5">
          <section className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-[#EFEAE4] dark:border-neutral-800">
              <div>
                <p className="font-mono-num text-xs font-semibold text-[#6B6560] dark:text-neutral-400">
                  {activeOrder.orderNo} · {activeOrder.deliveryDate} · {activeOrder.timeSlot}
                </p>
                <h2 className="font-display text-2xl font-semibold text-[#1C1917] dark:text-neutral-100 mt-1">
                  {isCancelled
                    ? 'Order Cancelled'
                    : ORDER_TIMELINE_STEPS[currentStepIdx]?.label ?? 'In Progress'}
                </h2>
                <p className="text-sm text-[#6B6560] dark:text-neutral-400 mt-0.5">
                  {isCancelled
                    ? activeOrder.declineReason || 'This order was cancelled.'
                    : ORDER_TIMELINE_STEPS[currentStepIdx]?.description}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="min-h-[40px] px-3.5 rounded-xl border border-[#E7E2DC] dark:border-neutral-700 text-xs font-semibold text-[#1C1917] dark:text-neutral-100 hover:bg-[#F3EFEA] dark:hover:bg-neutral-800 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Receipt
                </button>
                <button
                  type="button"
                  onClick={() => onReorder(activeOrder)}
                  className="min-h-[40px] px-3.5 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                  style={{ backgroundColor: 'var(--brand-accent)' }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reorder
                </button>
              </div>
            </div>

            {/* Swiggy-Style Live Status Timeline */}
            {isCancelled ? (
              <div className="py-6 flex items-center gap-3 text-red-700 dark:text-red-400">
                <XCircle className="h-6 w-6 shrink-0" />
                <div>
                  <p className="text-sm font-semibold">Order cancelled</p>
                  <p className="text-xs text-[#6B6560] dark:text-neutral-400">
                    Payment status: {activeOrder.paymentStatus}
                  </p>
                </div>
              </div>
            ) : (
              <div className="py-6">
                <ol className="space-y-4">
                  {ORDER_TIMELINE_STEPS.map((step, idx) => {
                    const completed = idx < currentStepIdx || activeOrder.status === 'delivered';
                    const isCurrent = idx === currentStepIdx && activeOrder.status !== 'delivered';
                    const historyMatch = [...activeOrder.history]
                      .reverse()
                      .find((h) => h.status === step.key);

                    return (
                      <li key={step.key} className="flex gap-3.5 items-start">
                        <div className="flex flex-col items-center">
                          <div
                            className={`h-7 w-7 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 transition-colors ${
                              completed
                                ? 'bg-emerald-600 text-white'
                                : isCurrent
                                  ? 'text-white'
                                  : 'bg-[#F3EFEA] dark:bg-neutral-800 text-[#8B837C]'
                            }`}
                            style={isCurrent ? { backgroundColor: 'var(--brand-accent)' } : undefined}
                          >
                            {completed ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                          </div>
                          {idx < ORDER_TIMELINE_STEPS.length - 1 && (
                            <div
                              className={`w-0.5 h-6 mt-1 ${
                                completed ? 'bg-emerald-600/40' : 'bg-[#E7E2DC] dark:bg-neutral-800'
                              }`}
                            />
                          )}
                        </div>
                        <div className="flex-1 min-w-0 pt-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <p
                              className={`text-sm font-semibold ${
                                completed || isCurrent
                                  ? 'text-[#1C1917] dark:text-neutral-100'
                                  : 'text-[#8B837C] dark:text-neutral-500'
                              }`}
                            >
                              {step.label}
                            </p>
                            {historyMatch && (
                              <span className="text-[11px] font-mono-num text-[#8B837C]">
                                {new Date(historyMatch.createdAt).toLocaleTimeString('en-IN', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#6B6560] dark:text-neutral-400">
                            {historyMatch?.note || step.description}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}

            {/* Payment & Delivery Breakdown */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-5 border-t border-[#EFEAE4] dark:border-neutral-800 text-sm">
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-[#6B6560] dark:text-neutral-400 flex items-center gap-1.5">
                  {activeOrder.fulfillmentType === 'pickup' ? (
                    <Store className="h-3.5 w-3.5" />
                  ) : (
                    <MapPin className="h-3.5 w-3.5" />
                  )}
                  {activeOrder.fulfillmentType === 'pickup' ? 'Bakery Pickup' : 'Delivery Address'}
                </p>
                {activeOrder.addressSnapshot ? (
                  <p className="text-xs text-[#3F3A36] dark:text-neutral-300 leading-relaxed">
                    <strong>{activeOrder.addressSnapshot.recipientName}</strong> ({activeOrder.addressSnapshot.phone})
                    <br />
                    {activeOrder.addressSnapshot.line1}
                    {activeOrder.addressSnapshot.line2 ? `, ${activeOrder.addressSnapshot.line2}` : ''},{' '}
                    {activeOrder.addressSnapshot.city} – {activeOrder.addressSnapshot.pincode}
                  </p>
                ) : (
                  <p className="text-xs text-[#3F3A36] dark:text-neutral-300">
                    Self pickup from {storeConfig.storeName} kitchen counter ({storeConfig.openHours})
                  </p>
                )}
                {activeOrder.customerNotes && (
                  <p className="text-xs text-[#6B6560] dark:text-neutral-400 pt-1">
                    Note: {activeOrder.customerNotes}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-[#6B6560] dark:text-neutral-400 flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5" />
                  Payment Summary
                </p>
                <div className="text-xs space-y-1">
                  <div className="flex justify-between">
                    <span className="text-[#6B6560] dark:text-neutral-400">Order Total</span>
                    <span className="font-mono-num font-semibold">{formatInr(activeOrder.total)}</span>
                  </div>
                  <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                    <span>Paid via UPI</span>
                    <span className="font-mono-num font-semibold">{formatInr(activeOrder.paidAmount)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#6B6560] dark:text-neutral-400">Balance on Delivery</span>
                    <span className="font-mono-num font-semibold">
                      {activeOrder.balanceDue === 0
                        ? 'Settled (₹0)'
                        : formatInr(activeOrder.balanceDue)}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Complete / Retry Pending Payment */}
            {['pending', 'failed'].includes(activeOrder.paymentStatus) &&
              activeOrder.status !== 'cancelled' && (
                <div className="mt-5 rounded-2xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-amber-900 dark:text-amber-300 flex items-center gap-1.5">
                      <CreditCard className="h-3.5 w-3.5" />
                      {activeOrder.paymentStatus === 'failed'
                        ? 'Payment failed — retry to confirm your baking slot'
                        : 'Awaiting advance payment to confirm with kitchen'}
                    </p>
                    <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80 mt-0.5">
                      Advance due: {formatInr(activeOrder.advanceAmount)} · Full total: {formatInr(activeOrder.total)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={retryingPayment}
                      onClick={() => handleRetryPayment(activeOrder, 'advance')}
                      className="min-h-[40px] px-4 rounded-xl text-xs font-semibold text-white cursor-pointer whitespace-nowrap disabled:opacity-60"
                      style={{ backgroundColor: 'var(--brand-accent)' }}
                    >
                      {retryingPayment
                        ? 'Opening…'
                        : `Pay Advance ${formatInr(activeOrder.advanceAmount)}`}
                    </button>
                    {activeOrder.advanceAmount < activeOrder.total && (
                      <button
                        type="button"
                        disabled={retryingPayment}
                        onClick={() => handleRetryPayment(activeOrder, 'full')}
                        className="min-h-[40px] px-3.5 rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-semibold text-[#1C1917] dark:text-neutral-100 cursor-pointer whitespace-nowrap disabled:opacity-60"
                      >
                        Pay Full {formatInr(activeOrder.total)}
                      </button>
                    )}
                  </div>
                </div>
              )}

            {/* Ordered Items */}
            <div className="mt-5 pt-5 border-t border-[#EFEAE4] dark:border-neutral-800 space-y-3">
              <p className="text-xs font-semibold text-[#6B6560] dark:text-neutral-400">
                Order Items
              </p>
              {activeOrder.itemsSnapshot.map((item, idx) => (
                <div key={`${item.productId}-${idx}`} className="flex items-start gap-3">
                  <div className="h-14 w-14 rounded-xl overflow-hidden bg-[#F3EFEA] shrink-0">
                    <CakeImage src={item.imageUrl} alt={item.name} className="w-full h-full" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex justify-between gap-2 text-sm">
                      <span className="font-semibold text-[#1C1917] dark:text-neutral-100">
                        {item.qty} × {item.name}
                      </span>
                      <span className="font-mono-num font-semibold">
                        {formatInr(item.unitPrice * item.qty)}
                      </span>
                    </div>
                    <p className="text-xs text-[#6B6560] dark:text-neutral-400">
                      {item.variantLabel}
                      {item.customisation.message ? ` · Message: "${item.customisation.message}"` : ''}
                      {item.customisation.candles ? ' · Sparkler candles' : ''}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {/* Cancel before baking */}
            {['placed', 'confirmed'].includes(activeOrder.status) && (
              <div className="mt-5 pt-4 border-t border-[#EFEAE4] dark:border-neutral-800 flex items-center justify-between gap-3">
                <p className="text-xs text-[#6B6560] dark:text-neutral-400">
                  Need to cancel? Full advance refund is available before preparation starts.
                </p>
                <button
                  type="button"
                  disabled={cancellingId === activeOrder.id}
                  onClick={() => handleCancelOrder(activeOrder)}
                  className="min-h-[38px] px-3.5 rounded-xl border border-red-200 dark:border-red-900 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer whitespace-nowrap"
                >
                  {cancellingId === activeOrder.id ? 'Cancelling…' : 'Cancel Order'}
                </button>
              </div>
            )}
          </section>

          {/* Rate & Review Delivered Order */}
          {storeConfig.enableReviews && activeOrder.status === 'delivered' && (
            <section className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5">
              {activeOrder.review ? (
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100">
                      You rated this order {activeOrder.review.rating}/5
                    </p>
                    {activeOrder.review.comment && (
                      <p className="text-xs text-[#6B6560] dark:text-neutral-400 mt-1">
                        &ldquo;{activeOrder.review.comment}&rdquo;
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100">
                    How was your cake?
                  </h3>
                  <div className="flex items-center gap-1.5">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setReviewRating(star)}
                        aria-label={`Rate ${star} stars`}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-[#F3EFEA] dark:hover:bg-neutral-800 cursor-pointer"
                      >
                        <Star
                          className={`h-5 w-5 ${
                            star <= reviewRating
                              ? 'fill-amber-500 text-amber-500'
                              : 'text-[#CFC8C0] dark:text-neutral-700'
                          }`}
                        />
                      </button>
                    ))}
                  </div>
                  <textarea
                    rows={2}
                    value={reviewComment}
                    onChange={(e) => setReviewComment(e.target.value)}
                    placeholder="Share how the taste, frosting, and delivery experience were…"
                    className="w-full rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 p-3 text-sm"
                  />
                  <button
                    type="button"
                    disabled={submittingReview}
                    onClick={() => handleSubmitReview(activeOrder)}
                    className="min-h-[42px] px-5 rounded-xl text-xs font-semibold text-white cursor-pointer"
                    style={{ backgroundColor: 'var(--brand-accent)' }}
                  >
                    {submittingReview ? 'Submitting…' : 'Submit Review'}
                  </button>
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      {retrySession && (
        <PaymentCheckoutModal
          session={retrySession}
          onSuccess={(paidOrder) => {
            setRetrySession(null);
            onOrderUpdated(paidOrder);
            setFeedbackMsg('UPI payment verified! Bakery kitchen has been notified.');
          }}
          onPayLater={() => setRetrySession(null)}
        />
      )}
    </div>
  );
};
