import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Money } from '@rootslocker/shared';
import { logger } from '../lib/logger';
import type { CreatePaymentParams, CreatePaymentResult, PaymentProvider, ProviderWebhookResult } from './payments';

/**
 * Razorpay Standard Checkout.
 *
 * Flow: we create a Razorpay Order for the exact amount → the browser opens Razorpay's
 * checkout with that order id → on success Razorpay returns (order id, payment id, signature)
 * which the backend verifies with the key secret. The `payment.captured` / `order.paid`
 * webhook (signed with the webhook secret) confirms the same payment server-to-server, so
 * a payment is recorded even if the customer closes the browser before we hear back.
 *
 * Card details are entered on Razorpay's hosted checkout and never reach our servers.
 */
export interface RazorpayCredentials {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
}

/** Credentials that are missing or still the Terraform placeholder are treated as "not configured". */
export function isConfigured(c: Partial<RazorpayCredentials> | null | undefined): c is RazorpayCredentials {
  return !!c && [c.keyId, c.keySecret, c.webhookSecret].every((v) => typeof v === 'string' && v.length > 0 && !v.includes('PLACEHOLDER'));
}

/** Constant-time comparison of a hex HMAC-SHA256 signature. */
export function verifyHmac(payload: string, secret: string, signature: string | undefined): boolean {
  if (!signature) return false;
  const expected = createHmac('sha256', secret).update(payload).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

type Fetch = typeof fetch;

export interface RazorpayCheckoutResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export class RazorpayPaymentProvider implements PaymentProvider {
  readonly code = 'RAZORPAY';
  private readonly currencies: Set<string>;

  constructor(
    private readonly credentials: () => Promise<RazorpayCredentials | null>,
    currencies: string[] = ['INR'],
    private readonly http: Fetch = (...args) => fetch(...args),
    private readonly baseUrl = 'https://api.razorpay.com/v1',
  ) {
    this.currencies = new Set(currencies.map((c) => c.trim().toUpperCase()).filter(Boolean));
  }

  supports(currency: string) {
    return this.currencies.has(currency.toUpperCase());
  }

  async isReady() {
    return isConfigured(await this.credentials());
  }

  private async creds(): Promise<RazorpayCredentials> {
    const c = await this.credentials();
    if (!isConfigured(c)) throw new Error('Razorpay is not configured');
    return c;
  }

  private async call<T>(path: string, body: unknown): Promise<T> {
    const c = await this.creds();
    const res = await this.http(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${c.keyId}:${c.keySecret}`).toString('base64')}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as T & { error?: { code?: string; description?: string } };
    if (!res.ok) {
      // Razorpay error descriptions contain no card data; never log the request (it has the amount only).
      logger.warn('razorpay request failed', { path, status: res.status, code: data.error?.code, description: data.error?.description });
      throw new Error(`Razorpay error: ${data.error?.description ?? res.status}`);
    }
    return data;
  }

  async createPayment(p: CreatePaymentParams): Promise<CreatePaymentResult> {
    const c = await this.creds();
    const order = await this.call<{ id: string; amount: number; currency: string }>('/orders', {
      amount: p.amount.amount,
      currency: p.amount.currency,
      receipt: p.orderNumber.slice(0, 40),
      notes: { paymentId: p.paymentId, orderNumber: p.orderNumber },
    });
    return {
      status: 'PENDING',
      providerReference: order.id,
      nextAction: {
        type: 'CHECKOUT',
        checkout: { provider: 'RAZORPAY', keyId: c.keyId, orderId: order.id, amount: order.amount, currency: order.currency },
      },
    };
  }

  /** Verifies the signature Razorpay Checkout returns to the browser after a successful payment. */
  async verifyCheckout(r: RazorpayCheckoutResponse): Promise<boolean> {
    const c = await this.creds();
    return verifyHmac(`${r.razorpay_order_id}|${r.razorpay_payment_id}`, c.keySecret, r.razorpay_signature);
  }

  async refund(params: { providerReference?: string; providerPaymentId?: string; amount: Money }) {
    if (!params.providerPaymentId) return { ok: false };
    const refund = await this.call<{ id: string; status: string }>(`/payments/${encodeURIComponent(params.providerPaymentId)}/refund`, {
      amount: params.amount.amount,
      speed: 'normal',
    });
    return { ok: refund.status !== 'failed', reference: refund.id };
  }

  async parseWebhook(headers: Record<string, string | undefined>, rawBody: string): Promise<ProviderWebhookResult | null> {
    const c = await this.creds();
    if (!verifyHmac(rawBody, c.webhookSecret, headers['x-razorpay-signature'])) throw new Error('Invalid Razorpay webhook signature');
    const event = JSON.parse(rawBody) as {
      event: string;
      payload?: { payment?: { entity?: RazorpayPaymentEntity }; order?: { entity?: { id: string } } };
    };
    const payment = event.payload?.payment?.entity;
    if (!payment?.notes?.paymentId || !payment.order_id) return null;
    const base = {
      paymentId: payment.notes.paymentId,
      providerReference: payment.order_id,
      providerPaymentId: payment.id,
      amount: { amount: payment.amount, currency: payment.currency },
    };
    if (event.event === 'payment.captured' || event.event === 'order.paid') return { ...base, status: 'PAID' };
    if (event.event === 'payment.failed') return { ...base, status: 'FAILED', failureReason: payment.error_description ?? 'Payment failed' };
    return null;
  }
}

interface RazorpayPaymentEntity {
  id: string;
  order_id?: string;
  amount: number;
  currency: string;
  status: string;
  notes?: { paymentId?: string };
  error_description?: string;
}

/**
 * Loads credentials from the `payment-providers` secret (JSON: { "razorpay": { keyId, keySecret,
 * webhookSecret } }) or, for local testing, from RAZORPAY_* environment variables. Cached for
 * five minutes so a key rotation in Secrets Manager is picked up without a redeploy.
 */
export function razorpayCredentialLoader(env: NodeJS.ProcessEnv = process.env): () => Promise<RazorpayCredentials | null> {
  if (env.RAZORPAY_KEY_ID || env.RAZORPAY_KEY_SECRET) {
    const fromEnv = { keyId: env.RAZORPAY_KEY_ID ?? '', keySecret: env.RAZORPAY_KEY_SECRET ?? '', webhookSecret: env.RAZORPAY_WEBHOOK_SECRET ?? '' };
    return async () => (isConfigured(fromEnv) ? fromEnv : null);
  }
  const secretArn = env.PAYMENT_SECRET_ARN;
  if (!secretArn) return async () => null;
  let cached: { at: number; value: RazorpayCredentials | null } | undefined;
  return async () => {
    if (cached && Date.now() - cached.at < (cached.value ? 5 * 60_000 : 30_000)) return cached.value;
    try {
      const { SecretsManagerClient, GetSecretValueCommand } = await import('@aws-sdk/client-secrets-manager');
      const res = await new SecretsManagerClient({}).send(new GetSecretValueCommand({ SecretId: secretArn }));
      const parsed = JSON.parse(res.SecretString ?? '{}') as { razorpay?: Partial<RazorpayCredentials> };
      cached = { at: Date.now(), value: isConfigured(parsed.razorpay) ? parsed.razorpay : null };
    } catch (err) {
      logger.error('could not load payment provider secret', { err });
      cached = { at: Date.now(), value: null };
    }
    return cached.value;
  };
}
