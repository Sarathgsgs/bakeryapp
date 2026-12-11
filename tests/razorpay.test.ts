import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  signHmacSha256,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from '../src/lib/razorpay.ts';

describe('razorpay signatures', () => {
  it('verifies valid Razorpay payment HMAC and rejects tampered signatures', () => {
    const secret = 'rzp_test_secret_123';
    const orderId = 'order_abc123';
    const paymentId = 'pay_xyz789';
    const validSig = signHmacSha256(`${orderId}|${paymentId}`, secret);

    assert.equal(
      verifyRazorpayPaymentSignature(
        { razorpayOrderId: orderId, razorpayPaymentId: paymentId, razorpaySignature: validSig },
        secret,
      ),
      true,
    );

    assert.equal(
      verifyRazorpayPaymentSignature(
        { razorpayOrderId: orderId, razorpayPaymentId: paymentId, razorpaySignature: 'tampered' },
        secret,
      ),
      false,
    );

    assert.equal(
      verifyRazorpayPaymentSignature(
        { razorpayOrderId: orderId, razorpayPaymentId: '', razorpaySignature: validSig },
        secret,
      ),
      false,
    );
  });

  it('verifies raw HTTP body buffer for webhook signatures', () => {
    const webhookSecret = 'whsec_test_456';
    const rawBody = Buffer.from('{"event":"payment.captured","payload":{"payment":{"entity":{"id":"pay_1"}}}}');
    const sig = signHmacSha256(rawBody, webhookSecret);

    assert.equal(verifyRazorpayWebhookSignature(rawBody, sig, webhookSecret), true);
    assert.equal(
      verifyRazorpayWebhookSignature(Buffer.from('{"event":"tampered"}'), sig, webhookSecret),
      false,
    );
  });
});

