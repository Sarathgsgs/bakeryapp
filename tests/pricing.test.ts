import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calculateOrderTotals, calculatePromoDiscount } from '../src/shared/pricing.ts';

describe('calculatePromoDiscount', () => {
  it('computes percentage discounts up to maxDiscount', () => {
    const discount = calculatePromoDiscount(2000, {
      type: 'percent',
      value: 15,
      minOrder: 799,
      maxDiscount: 250,
    });
    assert.equal(discount, 250);
  });

  it('returns 0 when subtotal is below minOrder', () => {
    const discount = calculatePromoDiscount(500, {
      type: 'flat',
      value: 150,
      minOrder: 899,
      maxDiscount: 150,
    });
    assert.equal(discount, 0);
  });

  it('caps flat discount at subtotal', () => {
    const discount = calculatePromoDiscount(100, {
      type: 'flat',
      value: 150,
      minOrder: 50,
      maxDiscount: 200,
    });
    assert.equal(discount, 100);
  });
});

describe('calculateOrderTotals', () => {
  it('waives delivery fee for store pickup and computes advance split', () => {
    const result = calculateOrderTotals({
      subtotal: 1000,
      discount: 100,
      fulfillmentType: 'pickup',
      deliveryFee: 60,
      freeDeliveryAbove: 1499,
      advancePercent: 50,
      paymentMode: 'advance',
    });
    assert.deepEqual(result, {
      deliveryFee: 0,
      total: 900,
      advancePercent: 50,
      advanceAmount: 450,
      balanceOnDelivery: 450,
    });
  });

  it('charges delivery below free threshold and supports full payment', () => {
    const result = calculateOrderTotals({
      subtotal: 999,
      discount: 0,
      fulfillmentType: 'delivery',
      deliveryFee: 60,
      freeDeliveryAbove: 1499,
      advancePercent: 50,
      paymentMode: 'full',
    });
    assert.deepEqual(result, {
      deliveryFee: 60,
      total: 1059,
      advancePercent: 100,
      advanceAmount: 1059,
      balanceOnDelivery: 0,
    });
  });
});

