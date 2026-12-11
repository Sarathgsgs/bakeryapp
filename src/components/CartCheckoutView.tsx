import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  CreditCard,
  MapPin,
  Minus,
  Plus,
  ShieldCheck,
  Smartphone,
  Store,
  Tag,
  Trash2,
  Truck,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  DELIVERY_SLOTS,
  formatInr,
  type AddressDTO,
  type CartItem,
  type OrderDTO,
  type PromoDTO,
  type StoreConfigDTO,
  type UpiMethod,
  type UserProfileDTO,
} from '../shared/types.ts';
import { CakeImage } from './CakeImage.tsx';

interface CartCheckoutViewProps {
  cart: CartItem[];
  storeConfig: StoreConfigDTO;
  promos: PromoDTO[];
  user: UserProfileDTO | null;
  addresses: AddressDTO[];
  initialPromoCode?: string;
  onUpdateQty: (key: string, delta: number) => void;
  onRemoveItem: (key: string) => void;
  onClearCart: () => void;
  onSignIn: () => Promise<void>;
  onAddressCreated: (addr: AddressDTO) => void;
  onOrderCompleted: (order: OrderDTO) => void;
  onBrowseMenu: () => void;
}

function getDefaultDeliveryDate(minLeadHours: number): string {
  const now = new Date();
  const target = new Date(now.getTime() + Math.max(minLeadHours, 4) * 3600 * 1000);
  // If past 4 PM for next-day slots, advance to tomorrow
  if (now.getHours() >= 16 && target.getDate() === now.getDate()) {
    target.setDate(target.getDate() + 1);
  }
  return target.toISOString().slice(0, 10);
}

const UPI_APPS: Array<{ id: UpiMethod; name: string; sub: string }> = [
  { id: 'upi_gpay', name: 'Google Pay', sub: 'Instant UPI intent' },
  { id: 'upi_phonepe', name: 'PhonePe', sub: 'UPI & wallet' },
  { id: 'upi_paytm', name: 'Paytm UPI', sub: 'UPI intent' },
  { id: 'upi_bhim', name: 'BHIM / Any UPI', sub: 'Bank UPI app' },
  { id: 'card', name: 'Card / Netbanking', sub: 'Fallback checkout' },
];

export const CartCheckoutView: React.FC<CartCheckoutViewProps> = ({
  cart,
  storeConfig,
  promos,
  user,
  addresses,
  initialPromoCode = '',
  onUpdateQty,
  onRemoveItem,
  onClearCart,
  onSignIn,
  onAddressCreated,
  onOrderCompleted,
  onBrowseMenu,
}) => {
  const maxLeadHours = useMemo(
    () => Math.max(storeConfig.minLeadHours, ...cart.map((c) => c.leadTimeHours), 4),
    [cart, storeConfig.minLeadHours],
  );

  const [fulfillmentType, setFulfillmentType] = useState<'delivery' | 'pickup'>('delivery');
  const [selectedAddressId, setSelectedAddressId] = useState<number | null>(
    addresses.find((a) => a.isDefault)?.id ?? addresses[0]?.id ?? null,
  );
  const [showNewAddress, setShowNewAddress] = useState(addresses.length === 0);
  const [addrForm, setAddrForm] = useState({
    label: 'Home',
    recipientName: user?.name ?? '',
    phone: user?.phone ?? '',
    line1: '',
    line2: '',
    city: 'Bengaluru',
    pincode: '560034',
  });

  const [customerName, setCustomerName] = useState(user?.name ?? '');
  const [customerPhone, setCustomerPhone] = useState(user?.phone ?? '');
  const [deliveryDate, setDeliveryDate] = useState(() => getDefaultDeliveryDate(maxLeadHours));
  const [timeSlot, setTimeSlot] = useState(DELIVERY_SLOTS[3]);
  const [customerNotes, setCustomerNotes] = useState('');
  const [paymentMode, setPaymentMode] = useState<'advance' | 'full'>('advance');

  const [promoInput, setPromoInput] = useState(initialPromoCode);
  const [appliedPromo, setAppliedPromo] = useState<{ code: string; discount: number } | null>(null);
  const [promoError, setPromoError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  // Active UPI Payment Modal state
  const [paymentSheet, setPaymentSheet] = useState<{
    order: OrderDTO;
    razorpayOrderId: string;
    amount: number;
    fullTotal: number;
  } | null>(null);
  const [selectedUpi, setSelectedUpi] = useState<UpiMethod>('upi_gpay');
  const [verifyingPayment, setVerifyingPayment] = useState(false);
  const [paymentFailure, setPaymentFailure] = useState<string | null>(null);

  const subtotal = useMemo(
    () => cart.reduce((sum, item) => sum + item.unitPrice * item.qty, 0),
    [cart],
  );

  const discount = appliedPromo?.discount ?? 0;
  const deliveryFee =
    fulfillmentType === 'pickup'
      ? 0
      : subtotal >= storeConfig.freeDeliveryAbove
        ? 0
        : storeConfig.deliveryFee;
  const total = Math.max(0, subtotal - discount + deliveryFee);
  const advancePayable =
    paymentMode === 'full' ? total : Math.ceil((total * storeConfig.advancePercent) / 100);
  const balanceOnDelivery = Math.max(0, total - advancePayable);

  const applyPromoCode = async (codeToTry?: string) => {
    const code = (codeToTry ?? promoInput).trim().toUpperCase();
    if (!code) return;
    setPromoError(null);
    try {
      const res = await fetch('/api/promos/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, subtotal }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAppliedPromo(null);
        setPromoError(data.error || 'Coupon could not be applied.');
        return;
      }
      setPromoInput(data.promo.code);
      setAppliedPromo({ code: data.promo.code, discount: data.discount });
    } catch {
      setPromoError('Unable to validate coupon right now.');
    }
  };

  const handleSaveAddress = async () => {
    if (!addrForm.line1.trim() || !addrForm.city.trim() || !addrForm.pincode.trim()) {
      setCheckoutError('Please complete street address, city, and pincode.');
      return;
    }
    try {
      const res = await authFetch('/api/addresses', {
        method: 'POST',
        body: JSON.stringify({
          ...addrForm,
          recipientName: addrForm.recipientName.trim() || customerName || user?.name || 'Customer',
          phone: addrForm.phone.trim() || customerPhone || '9876543210',
          isDefault: addresses.length === 0,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCheckoutError(data.error || 'Could not save address.');
        return;
      }
      onAddressCreated(data.address);
      setSelectedAddressId(data.address.id);
      setShowNewAddress(false);
      setCheckoutError(null);
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Unable to save address.');
    }
  };

  const handleCreateOrder = async () => {
    setCheckoutError(null);
    if (!user) {
      await onSignIn();
      return;
    }

    const finalName = (customerName || user.name || '').trim();
    const finalPhone = (customerPhone || user.phone || addrForm.phone || '').trim();

    if (!finalName || finalPhone.length < 6) {
      setCheckoutError('Please enter your name and 10-digit mobile number for delivery updates.');
      return;
    }

    let addressPayload = null;
    if (fulfillmentType === 'delivery') {
      const picked = addresses.find((a) => a.id === selectedAddressId);
      if (picked) {
        addressPayload = {
          label: picked.label,
          recipientName: picked.recipientName,
          phone: picked.phone,
          line1: picked.line1,
          line2: picked.line2 ?? '',
          city: picked.city,
          pincode: picked.pincode,
        };
      } else if (addrForm.line1.trim() && addrForm.city.trim() && addrForm.pincode.trim()) {
        addressPayload = {
          label: addrForm.label || 'Home',
          recipientName: addrForm.recipientName.trim() || finalName,
          phone: addrForm.phone.trim() || finalPhone,
          line1: addrForm.line1.trim(),
          line2: addrForm.line2.trim(),
          city: addrForm.city.trim(),
          pincode: addrForm.pincode.trim(),
        };
      } else {
        setCheckoutError('Please select or enter a delivery address.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await authFetch('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          fulfillmentType,
          addressId: selectedAddressId,
          address: addressPayload,
          customerName: finalName,
          customerPhone: finalPhone,
          deliveryDate,
          timeSlot,
          promoCode: appliedPromo?.code || undefined,
          customerNotes: customerNotes.trim() || undefined,
          paymentMode,
          items: cart.map((item) => ({
            productId: item.productId,
            variantId: item.variantId,
            qty: item.qty,
            customisation: item.customisation,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCheckoutError(data.error || 'Could not place order.');
        return;
      }

      setPaymentFailure(null);
      setPaymentSheet({
        order: data.order,
        razorpayOrderId: data.paymentSession.razorpayOrderId,
        amount: data.paymentSession.amount,
        fullTotal: data.paymentSession.fullTotal,
      });
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Unable to create order.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmUpiPayment = async (simulateFail = false) => {
    if (!paymentSheet) return;
    setVerifyingPayment(true);
    setPaymentFailure(null);
    try {
      const res = await authFetch('/api/payments/verify', {
        method: 'POST',
        body: JSON.stringify({
          orderId: paymentSheet.order.id,
          razorpayOrderId: paymentSheet.razorpayOrderId,
          method: selectedUpi,
          paymentMode,
          simulateFail,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPaymentFailure(data.error || 'Payment failed. Please retry.');
        return;
      }
      onClearCart();
      setPaymentSheet(null);
      onOrderCompleted(data.order);
    } catch (err) {
      setPaymentFailure(err instanceof Error ? err.message : 'Payment verification failed.');
    } finally {
      setVerifyingPayment(false);
    }
  };

  if (cart.length === 0 && !paymentSheet) {
    return (
      <div className="max-w-lg mx-auto py-16 px-4 text-center">
        <div className="h-16 w-16 rounded-2xl bg-[#F3EFEA] dark:bg-neutral-800 flex items-center justify-center mx-auto mb-4 text-[#8B837C]">
          <Truck className="h-7 w-7" />
        </div>
        <h2 className="font-display text-2xl font-semibold text-[#1C1917] dark:text-neutral-100">
          Your cake box is empty
        </h2>
        <p className="mt-2 text-sm text-[#6B6560] dark:text-neutral-400">
          Browse fresh handcrafted cakes, customize your weight and message, and reserve your slot with a UPI advance.
        </p>
        <button
          type="button"
          onClick={onBrowseMenu}
          className="mt-6 min-h-[46px] px-6 rounded-xl text-sm font-semibold text-white cursor-pointer"
          style={{ backgroundColor: 'var(--brand-accent)' }}
        >
          Explore Cake Menu
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 pb-28 md:pb-12">
      <div className="mb-6">
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1C1917] dark:text-neutral-100">
          Checkout &amp; Delivery Slot
        </h1>
        <p className="text-sm text-[#6B6560] dark:text-neutral-400 mt-1">
          Minimum {maxLeadHours} hours notice for fresh baking · {storeConfig.advancePercent}% UPI advance locks your slot
        </p>
      </div>

      {checkoutError && (
        <div className="mb-5 rounded-2xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300 flex items-center gap-2.5">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{checkoutError}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Items, Fulfillment, Slot, Address */}
        <div className="lg:col-span-7 space-y-5">
          {/* Cart Items */}
          <section className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 sm:p-5">
            <h2 className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100 mb-3">
              Items in Your Box ({cart.reduce((s, i) => s + i.qty, 0)})
            </h2>
            <div className="divide-y divide-[#EFEAE4] dark:divide-neutral-800">
              {cart.map((item) => (
                <div key={item.key} className="py-3.5 first:pt-0 last:pb-0 flex gap-3.5">
                  <div className="h-20 w-20 rounded-xl overflow-hidden shrink-0 bg-[#F3EFEA] dark:bg-neutral-800">
                    <CakeImage src={item.imageUrl} alt={item.name} className="w-full h-full" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100">
                          {item.name}
                        </p>
                        <p className="text-xs text-[#6B6560] dark:text-neutral-400">
                          {item.variantLabel} · {item.isEggless ? 'Eggless' : 'Contains Egg'}
                        </p>
                      </div>
                      <p className="text-sm font-semibold font-mono-num text-[#1C1917] dark:text-neutral-100 whitespace-nowrap">
                        {formatInr(item.unitPrice * item.qty)}
                      </p>
                    </div>

                    {(item.customisation.message ||
                      item.customisation.photoDataUrl ||
                      item.customisation.candles ||
                      item.customisation.topperText) && (
                      <div className="mt-2 text-xs text-[#57524E] dark:text-neutral-300 space-y-0.5">
                        {item.customisation.message && (
                          <p>Message: &ldquo;{item.customisation.message}&rdquo;</p>
                        )}
                        {item.customisation.topperText && (
                          <p>Topper: {item.customisation.topperText}</p>
                        )}
                        {item.customisation.candles && <p>Add-on: Sparkler Candles (+₹40)</p>}
                        {item.customisation.photoDataUrl && (
                          <div className="flex items-center gap-2 pt-1">
                            <img
                              src={item.customisation.photoDataUrl}
                              alt="Cake photo print"
                              className="h-8 w-8 rounded-md object-cover border border-[#E7E2DC]"
                            />
                            <span>Edible photo print attached (+₹150)</span>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="mt-3 flex items-center justify-between">
                      <div className="inline-flex items-center rounded-xl border border-[#E7E2DC] dark:border-neutral-700 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => onUpdateQty(item.key, -1)}
                          aria-label="Decrease quantity"
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center text-[#1C1917] dark:text-neutral-100 hover:bg-[#F3EFEA] dark:hover:bg-neutral-800 cursor-pointer"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="px-3 text-xs font-semibold font-mono-num">
                          {item.qty}
                        </span>
                        <button
                          type="button"
                          onClick={() => onUpdateQty(item.key, 1)}
                          aria-label="Increase quantity"
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center text-[#1C1917] dark:text-neutral-100 hover:bg-[#F3EFEA] dark:hover:bg-neutral-800 cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemoveItem(item.key)}
                        className="min-h-[36px] px-2 text-xs text-[#6B6560] hover:text-red-600 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Delivery vs Pickup + Date & Time Slot */}
          <section className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100">
                Delivery Schedule
              </h2>
              <div className="inline-flex p-1 rounded-xl bg-[#F3EFEA] dark:bg-neutral-800">
                <button
                  type="button"
                  onClick={() => setFulfillmentType('delivery')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    fulfillmentType === 'delivery'
                      ? 'bg-white dark:bg-neutral-900 text-[#1C1917] dark:text-neutral-100 shadow-xs'
                      : 'text-[#6B6560] dark:text-neutral-400'
                  }`}
                >
                  <Truck className="h-3.5 w-3.5" />
                  Delivery
                </button>
                <button
                  type="button"
                  onClick={() => setFulfillmentType('pickup')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    fulfillmentType === 'pickup'
                      ? 'bg-white dark:bg-neutral-900 text-[#1C1917] dark:text-neutral-100 shadow-xs'
                      : 'text-[#6B6560] dark:text-neutral-400'
                  }`}
                >
                  <Store className="h-3.5 w-3.5" />
                  Pickup
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 flex items-center gap-1.5 mb-1.5">
                  <Calendar className="h-3.5 w-3.5" />
                  Celebration Date
                </label>
                <input
                  type="date"
                  min={new Date().toISOString().slice(0, 10)}
                  value={deliveryDate}
                  onChange={(e) => setDeliveryDate(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm text-[#1C1917] dark:text-neutral-100 focus:outline-none focus:border-[var(--brand-accent)]"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 flex items-center gap-1.5 mb-1.5">
                  <Clock className="h-3.5 w-3.5" />
                  Time Slot
                </label>
                <select
                  value={timeSlot}
                  onChange={(e) => setTimeSlot(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm text-[#1C1917] dark:text-neutral-100 focus:outline-none focus:border-[var(--brand-accent)]"
                >
                  {DELIVERY_SLOTS.map((slot) => (
                    <option key={slot} value={slot}>
                      {slot}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Contact Info */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1.5">
                  Your Name
                </label>
                <input
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Full name"
                  className="w-full min-h-[44px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm text-[#1C1917] dark:text-neutral-100"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1.5">
                  Mobile Number (WhatsApp / Delivery Call)
                </label>
                <input
                  type="tel"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="w-full min-h-[44px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm text-[#1C1917] dark:text-neutral-100"
                />
              </div>
            </div>

            {/* Delivery Address Book */}
            {fulfillmentType === 'delivery' && (
              <div className="pt-2 border-t border-[#EFEAE4] dark:border-neutral-800 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#1C1917] dark:text-neutral-100 flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5" />
                    Delivery Address
                  </span>
                  {addresses.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowNewAddress((s) => !s)}
                      className="text-xs font-semibold cursor-pointer"
                      style={{ color: 'var(--brand-accent)' }}
                    >
                      {showNewAddress ? 'Choose Saved' : '+ Add New Address'}
                    </button>
                  )}
                </div>

                {!showNewAddress && addresses.length > 0 ? (
                  <div className="space-y-2">
                    {addresses.map((addr) => {
                      const active = addr.id === selectedAddressId;
                      return (
                        <button
                          key={addr.id}
                          type="button"
                          onClick={() => setSelectedAddressId(addr.id)}
                          className={`w-full text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                            active
                              ? 'border-[var(--brand-accent)] bg-[var(--brand-accent-soft)]'
                              : 'border-[#E7E2DC] dark:border-neutral-700'
                          }`}
                        >
                          <div className="flex items-center justify-between text-xs font-semibold text-[#1C1917] dark:text-neutral-100">
                            <span>{addr.label} · {addr.recipientName}</span>
                            <span>{addr.phone}</span>
                          </div>
                          <p className="text-xs text-[#6B6560] dark:text-neutral-400 mt-1">
                            {addr.line1}{addr.line2 ? `, ${addr.line2}` : ''}, {addr.city} – {addr.pincode}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={addrForm.label}
                      onChange={(e) => setAddrForm({ ...addrForm, label: e.target.value })}
                      placeholder="Label (Home / Office)"
                      className="min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm"
                    />
                    <input
                      type="text"
                      value={addrForm.line1}
                      onChange={(e) => setAddrForm({ ...addrForm, line1: e.target.value })}
                      placeholder="Flat / House No., Building, Street"
                      className="min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm sm:col-span-2"
                    />
                    <input
                      type="text"
                      value={addrForm.line2}
                      onChange={(e) => setAddrForm({ ...addrForm, line2: e.target.value })}
                      placeholder="Landmark (Optional)"
                      className="min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm sm:col-span-2"
                    />
                    <input
                      type="text"
                      value={addrForm.city}
                      onChange={(e) => setAddrForm({ ...addrForm, city: e.target.value })}
                      placeholder="City"
                      className="min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm"
                    />
                    <input
                      type="text"
                      value={addrForm.pincode}
                      onChange={(e) => setAddrForm({ ...addrForm, pincode: e.target.value })}
                      placeholder="Pincode"
                      className="min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm"
                    />
                    {user && (
                      <button
                        type="button"
                        onClick={handleSaveAddress}
                        className="sm:col-span-2 min-h-[40px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 text-xs font-semibold text-[#1C1917] dark:text-neutral-100 hover:bg-[#F3EFEA] dark:hover:bg-neutral-800 cursor-pointer"
                      >
                        Save to Address Book
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="text-xs font-medium text-[#57524E] dark:text-neutral-400 block mb-1.5">
                Delivery Instructions (Optional)
              </label>
              <input
                type="text"
                value={customerNotes}
                onChange={(e) => setCustomerNotes(e.target.value)}
                placeholder="e.g. Surprise delivery — please call at gate, do not ring bell"
                className="w-full min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm"
              />
            </div>
          </section>
        </div>

        {/* Right Column: Promo, UPI Advance Model & Bill Summary */}
        <div className="lg:col-span-5 space-y-5 lg:sticky lg:top-20">
          {/* Coupons */}
          {storeConfig.enableCoupons && (
            <section className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 sm:p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#1C1917] dark:text-neutral-100">
                <Tag className="h-4 w-4" style={{ color: 'var(--brand-accent)' }} />
                <span>Apply Coupon</span>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={promoInput}
                  onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                  placeholder="Enter code (e.g. LEO15)"
                  className="flex-1 min-h-[42px] rounded-xl border border-[#E7E2DC] dark:border-neutral-700 bg-[#FAF8F6] dark:bg-neutral-950 px-3 text-sm font-mono-num uppercase"
                />
                <button
                  type="button"
                  onClick={() => applyPromoCode()}
                  className="min-h-[42px] px-4 rounded-xl text-xs font-semibold text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--brand-accent)' }}
                >
                  Apply
                </button>
              </div>
              {promoError && <p className="text-xs text-red-600 dark:text-red-400">{promoError}</p>}
              {appliedPromo && (
                <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                  {appliedPromo.code} applied — you save {formatInr(appliedPromo.discount)}!
                </p>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                {promos.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyPromoCode(p.code)}
                    className="text-xs px-2.5 py-1.5 rounded-lg border border-dashed border-[#D6D0C9] dark:border-neutral-700 text-[#57524E] dark:text-neutral-300 hover:border-[var(--brand-accent)] cursor-pointer font-mono-num"
                  >
                    {p.code}
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* UPI Advance Selector & Bill Summary */}
          <section className="rounded-2xl border border-[#E7E2DC] dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 sm:p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[#1C1917] dark:text-neutral-100">
              Payment Option
            </h2>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setPaymentMode('advance')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  paymentMode === 'advance'
                    ? 'border-[var(--brand-accent)] bg-[var(--brand-accent-soft)]'
                    : 'border-[#E7E2DC] dark:border-neutral-700'
                }`}
              >
                <p className="text-xs font-semibold text-[#1C1917] dark:text-neutral-100">
                  Pay {storeConfig.advancePercent}% Advance
                </p>
                <p className="text-sm font-bold font-mono-num mt-0.5" style={{ color: 'var(--brand-accent)' }}>
                  {formatInr(Math.ceil((total * storeConfig.advancePercent) / 100))} now
                </p>
                <p className="text-[11px] text-[#6B6560] dark:text-neutral-400 mt-0.5">
                  Balance on delivery
                </p>
              </button>
              <button
                type="button"
                onClick={() => setPaymentMode('full')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  paymentMode === 'full'
                    ? 'border-[var(--brand-accent)] bg-[var(--brand-accent-soft)]'
                    : 'border-[#E7E2DC] dark:border-neutral-700'
                }`}
              >
                <p className="text-xs font-semibold text-[#1C1917] dark:text-neutral-100">
                  Pay Full Amount
                </p>
                <p className="text-sm font-bold font-mono-num mt-0.5 text-[#1C1917] dark:text-neutral-100">
                  {formatInr(total)} now
                </p>
                <p className="text-[11px] text-[#6B6560] dark:text-neutral-400 mt-0.5">
                  Zero balance due
                </p>
              </button>
            </div>

            <div className="space-y-2 pt-2 border-t border-[#EFEAE4] dark:border-neutral-800 text-sm">
              <div className="flex justify-between text-[#57524E] dark:text-neutral-300">
                <span>Item subtotal</span>
                <span className="font-mono-num">{formatInr(subtotal)}</span>
              </div>
              {discount > 0 && (
                <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                  <span>Coupon ({appliedPromo?.code})</span>
                  <span className="font-mono-num">−{formatInr(discount)}</span>
                </div>
              )}
              <div className="flex justify-between text-[#57524E] dark:text-neutral-300">
                <span>{fulfillmentType === 'pickup' ? 'Bakery pickup' : 'Insulated cake delivery'}</span>
                <span className="font-mono-num">
                  {deliveryFee === 0 ? 'Free' : formatInr(deliveryFee)}
                </span>
              </div>
              <div className="flex justify-between font-semibold text-[#1C1917] dark:text-neutral-100 pt-2 border-t border-[#EFEAE4] dark:border-neutral-800">
                <span>Order Total</span>
                <span className="font-mono-num">{formatInr(total)}</span>
              </div>
              <div className="flex justify-between text-xs text-[#6B6560] dark:text-neutral-400">
                <span>Payable now via UPI</span>
                <span className="font-mono-num font-semibold text-[#1C1917] dark:text-neutral-100">
                  {formatInr(advancePayable)}
                </span>
              </div>
              {balanceOnDelivery > 0 && (
                <div className="flex justify-between text-xs text-[#6B6560] dark:text-neutral-400">
                  <span>Collect on delivery</span>
                  <span className="font-mono-num">{formatInr(balanceOnDelivery)}</span>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={handleCreateOrder}
              className="w-full min-h-[50px] rounded-xl text-sm font-semibold text-white flex items-center justify-center gap-2 transition-all active:scale-[0.98] disabled:opacity-60 cursor-pointer"
              style={{ backgroundColor: 'var(--brand-accent)' }}
            >
              {!user ? (
                <>Sign in with Google to Pay {formatInr(advancePayable)}</>
              ) : submitting ? (
                <>Preparing secure UPI checkout…</>
              ) : (
                <>
                  Proceed to UPI Payment · {formatInr(advancePayable)}
                  <ChevronRight className="h-4 w-4" />
                </>
              )}
            </button>

            <p className="text-[11px] text-center text-[#8B837C] flex items-center justify-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5" />
              Server-calculated pricing · HMAC verified checkout
            </p>
          </section>
        </div>
      </div>

      {/* UPI Advance Payment Checkout Modal */}
      {paymentSheet && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-neutral-900 border border-[#E7E2DC] dark:border-neutral-800 p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-[#6B6560] dark:text-neutral-400 font-mono-num">
                  Order {paymentSheet.order.orderNo}
                </p>
                <h3 className="font-display text-xl font-semibold text-[#1C1917] dark:text-neutral-100 mt-0.5">
                  UPI Advance Checkout
                </h3>
              </div>
              <div className="text-right">
                <p className="text-[11px] text-[#6B6560] dark:text-neutral-400">Pay now</p>
                <p className="text-xl font-bold font-mono-num" style={{ color: 'var(--brand-accent)' }}>
                  {formatInr(paymentSheet.amount)}
                </p>
              </div>
            </div>

            {paymentFailure && (
              <div className="mt-4 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{paymentFailure}</span>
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
                disabled={verifyingPayment}
                onClick={() => handleConfirmUpiPayment(false)}
                className="w-full min-h-[48px] rounded-xl text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60 cursor-pointer"
                style={{ backgroundColor: 'var(--brand-accent)' }}
              >
                {verifyingPayment
                  ? 'Verifying UPI payment signature…'
                  : `Confirm & Pay ${formatInr(paymentSheet.amount)}`}
              </button>
              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={verifyingPayment}
                  onClick={() => handleConfirmUpiPayment(true)}
                  className="text-xs text-[#6B6560] hover:text-red-600 cursor-pointer"
                >
                  Simulate payment failure
                </button>
                <button
                  type="button"
                  disabled={verifyingPayment}
                  onClick={() => setPaymentSheet(null)}
                  className="text-xs font-medium text-[#6B6560] hover:text-[#1C1917] dark:hover:text-neutral-200 cursor-pointer"
                >
                  Pay later
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
