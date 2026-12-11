import { authFetch } from './firebase.ts';
import type { OrderDTO } from '../shared/types.ts';

export interface RazorpaySuccessResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

interface RazorpayInstance {
  open: () => void;
  on: (event: string, handler: (resp: { error?: { description?: string } }) => void) => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

let razorpayLoadPromise: Promise<void> | null = null;

export function loadRazorpayScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Razorpay Checkout requires a browser environment.'));
  }
  if (window.Razorpay) return Promise.resolve();
  if (razorpayLoadPromise) return razorpayLoadPromise;

  razorpayLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      razorpayLoadPromise = null;
      reject(new Error('Unable to load Razorpay Checkout. Please check your internet connection.'));
    };
    document.head.appendChild(script);
  });

  return razorpayLoadPromise;
}

export async function openRazorpayCheckout(params: {
  keyId: string;
  razorpayOrderId: string;
  amountInr: number;
  storeName: string;
  accentColor: string;
  orderNo: string;
  customerName: string;
  customerEmail?: string;
  customerPhone: string;
}): Promise<RazorpaySuccessResponse> {
  await loadRazorpayScript();
  if (!window.Razorpay) {
    throw new Error('Razorpay SDK unavailable.');
  }

  return new Promise((resolve, reject) => {
    let settled = false;

    const rzp = new window.Razorpay!({
      key: params.keyId,
      amount: Math.max(100, Math.round(params.amountInr * 100)),
      currency: 'INR',
      name: params.storeName,
      description: `Cake Order ${params.orderNo}`,
      order_id: params.razorpayOrderId,
      prefill: {
        name: params.customerName,
        email: params.customerEmail ?? '',
        contact: params.customerPhone,
      },
      theme: {
        color: params.accentColor,
      },
      modal: {
        ondismiss: () => {
          if (!settled) {
            settled = true;
            reject(new Error('Payment window closed before completion. You can retry anytime from your Orders tab.'));
          }
        },
      },
      handler: (response: RazorpaySuccessResponse) => {
        if (!settled) {
          settled = true;
          resolve(response);
        }
      },
    });

    rzp.on('payment.failed', (resp) => {
      if (!settled) {
        settled = true;
        reject(new Error(resp?.error?.description || 'Payment was declined by your bank or UPI app.'));
      }
    });

    rzp.open();
  });
}

export async function runRazorpayLiveCheckout(params: {
  keyId: string;
  order: OrderDTO;
  razorpayOrderId: string;
  amountInr: number;
  paymentMode: 'advance' | 'full';
  storeName: string;
  accentColor: string;
  customerEmail?: string;
}): Promise<OrderDTO> {
  const response = await openRazorpayCheckout({
    keyId: params.keyId,
    razorpayOrderId: params.razorpayOrderId,
    amountInr: params.amountInr,
    storeName: params.storeName,
    accentColor: params.accentColor,
    orderNo: params.order.orderNo,
    customerName: params.order.customerName,
    customerEmail: params.customerEmail,
    customerPhone: params.order.customerPhone,
  });

  const verifyRes = await authFetch('/api/payments/verify', {
    method: 'POST',
    body: JSON.stringify({
      orderId: params.order.id,
      razorpayOrderId: response.razorpay_order_id || params.razorpayOrderId,
      razorpayPaymentId: response.razorpay_payment_id,
      razorpaySignature: response.razorpay_signature,
      method: 'razorpay',
      paymentMode: params.paymentMode,
    }),
  });

  const verifyData = await verifyRes.json();
  if (!verifyRes.ok || !verifyData.order) {
    throw new Error(verifyData.error || 'Payment verification failed.');
  }

  return verifyData.order as OrderDTO;
}
