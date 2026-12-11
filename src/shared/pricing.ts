export interface PromoCalculationInput {
  type: string;
  value: number;
  minOrder: number;
  maxDiscount: number;
}

export function calculatePromoDiscount(
  subtotal: number,
  promo: PromoCalculationInput | null | undefined,
): number {
  if (!promo || subtotal < promo.minOrder) return 0;
  const raw =
    promo.type === 'percent'
      ? Math.round((subtotal * promo.value) / 100)
      : promo.value;
  return Math.max(0, Math.min(raw, promo.maxDiscount, subtotal));
}

export interface OrderPricingInput {
  subtotal: number;
  discount: number;
  fulfillmentType: 'delivery' | 'pickup';
  deliveryFee: number;
  freeDeliveryAbove: number;
  advancePercent: number;
  paymentMode: 'advance' | 'full';
}

export function calculateOrderTotals(input: OrderPricingInput) {
  const effectiveDeliveryFee =
    input.fulfillmentType === 'pickup'
      ? 0
      : input.subtotal >= input.freeDeliveryAbove
        ? 0
        : input.deliveryFee;

  const total = Math.max(0, input.subtotal - input.discount + effectiveDeliveryFee);
  const effectiveAdvancePercent = input.paymentMode === 'full' ? 100 : input.advancePercent;
  const advanceAmount =
    input.paymentMode === 'full'
      ? total
      : Math.ceil((total * effectiveAdvancePercent) / 100);
  const balanceOnDelivery = Math.max(0, total - advanceAmount);

  return {
    deliveryFee: effectiveDeliveryFee,
    total,
    advancePercent: effectiveAdvancePercent,
    advanceAmount,
    balanceOnDelivery,
  };
}

