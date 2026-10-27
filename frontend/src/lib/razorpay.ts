import type { ProviderCheckout } from '@rootslocker/shared';

/** Fields Razorpay Checkout returns after a successful payment; verified by our backend. */
export interface RazorpaySuccess {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayInstance {
  open(): void;
  on(event: 'payment.failed', cb: (resp: { error?: { description?: string } }) => void): void;
}
type RazorpayCtor = new (options: Record<string, unknown>) => RazorpayInstance;

const SCRIPT_URL = 'https://checkout.razorpay.com/v1/checkout.js';
let loading: Promise<RazorpayCtor> | undefined;

/** Loads Razorpay's checkout script once, only when a customer actually pays. */
export function loadRazorpay(): Promise<RazorpayCtor> {
  const w = window as unknown as { Razorpay?: RazorpayCtor };
  if (w.Razorpay) return Promise.resolve(w.Razorpay);
  loading ??= new Promise<RazorpayCtor>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => (w.Razorpay ? resolve(w.Razorpay) : reject(new Error('Razorpay failed to load')));
    script.onerror = () => {
      loading = undefined;
      reject(new Error('Could not load the payment window. Check your connection and try again.'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/**
 * Opens Razorpay Checkout. Resolves with the signed response on success, null if the customer
 * closes the window; rejects with the reason if a payment attempt fails.
 */
export async function openRazorpayCheckout(
  checkout: ProviderCheckout,
  details: { description: string; email?: string; name?: string },
): Promise<RazorpaySuccess | null> {
  const Razorpay = await loadRazorpay();
  return new Promise((resolve, reject) => {
    const rzp = new Razorpay({
      key: checkout.keyId,
      order_id: checkout.orderId,
      amount: checkout.amount,
      currency: checkout.currency,
      name: 'ROOTSLOCKER',
      description: details.description,
      prefill: { email: details.email, name: details.name },
      theme: { color: '#1A245A' },
      handler: (resp: RazorpaySuccess) => resolve(resp),
      modal: { ondismiss: () => resolve(null) },
    });
    rzp.on('payment.failed', (resp) => reject(new Error(resp.error?.description ?? 'Payment failed')));
    rzp.open();
  });
}
