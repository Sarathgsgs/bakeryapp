import crypto from 'crypto';

export function getRazorpayCredentials() {
  const keyId = process.env['RAZORPAY_KEY_ID']?.trim() ?? '';
  const keySecret = process.env['RAZORPAY_KEY_SECRET']?.trim() ?? '';
  const webhookSecret = process.env['RAZORPAY_WEBHOOK_SECRET']?.trim() || keySecret;
  const forceTestMode = process.env['PAYMENT_MODE']?.trim().toLowerCase() === 'test';
  return {
    keyId,
    keySecret,
    webhookSecret,
    forceTestMode,
  };
}

export function isRazorpayLiveConfigured(): boolean {
  const { keyId, keySecret, forceTestMode } = getRazorpayCredentials();
  return !forceTestMode && Boolean(keyId && keySecret);
}

export function signHmacSha256(payload: string | Buffer, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export function verifyHmacSignature(
  payload: string | Buffer,
  signature: string,
  secret: string,
): boolean {
  if (!signature || !secret) return false;
  const expected = signHmacSha256(payload, secret);
  const sigBuf = Buffer.from(signature.trim(), 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export async function createRazorpayOrder(params: {
  amountInr: number;
  receipt: string;
  notes?: Record<string, string>;
}): Promise<{ id: string; amount: number; currency: string }> {
  const { keyId, keySecret } = getRazorpayCredentials();
  if (!keyId || !keySecret) {
    throw new Error('Razorpay API credentials are not configured.');
  }

  const amountPaise = Math.max(100, Math.round(params.amountInr * 100));
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');

  const response = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: amountPaise,
      currency: 'INR',
      receipt: params.receipt.slice(0, 40),
      notes: params.notes ?? {},
    }),
    signal: AbortSignal.timeout(15000),
  });

  const body = (await response.json()) as {
    id?: string;
    amount?: number;
    currency?: string;
    error?: { description?: string };
  };

  if (!response.ok || !body.id) {
    const reason = body?.error?.description || `Razorpay order creation failed (${response.status})`;
    throw new Error(reason);
  }

  return {
    id: body.id,
    amount: body.amount ?? amountPaise,
    currency: body.currency ?? 'INR',
  };
}

export function verifyRazorpayPaymentSignature(
  params: {
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
  },
  secretOverride?: string,
): boolean {
  const secret = secretOverride ?? getRazorpayCredentials().keySecret;
  if (!secret || !params.razorpayOrderId || !params.razorpayPaymentId || !params.razorpaySignature) {
    return false;
  }
  const signedPayload = `${params.razorpayOrderId}|${params.razorpayPaymentId}`;
  return verifyHmacSignature(signedPayload, params.razorpaySignature, secret);
}

export function verifyRazorpayWebhookSignature(
  rawBody: Buffer | string,
  signature: string,
  secretOverride?: string,
): boolean {
  const secret = secretOverride ?? getRazorpayCredentials().webhookSecret;
  return verifyHmacSignature(rawBody, signature, secret);
}

