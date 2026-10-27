import type { Money, PaymentNextAction, PaymentStatus } from '@rootslocker/shared';

/**
 * Payment provider abstraction. Card data never touches ROOTSLOCKER servers — providers
 * host the payment page (redirect) or the payment is arranged offline (manual).
 * Adding Razorpay/Stripe/PayPal/Japanese methods = implementing this interface and
 * registering it in `PaymentProviderRegistry`; no workflow code changes.
 */
export interface CreatePaymentParams {
  paymentId: string;
  orderNumber: string;
  amount: Money;
  customerEmail: string;
  description: string;
  returnUrl: string;
}

export interface CreatePaymentResult {
  status: PaymentStatus;
  providerReference?: string;
  nextAction: PaymentNextAction;
}

export interface ProviderWebhookResult {
  /** Our payment id, echoed back by the provider (e.g. Razorpay order notes). */
  paymentId: string;
  status: PaymentStatus;
  providerReference?: string;
  providerPaymentId?: string;
  /** What the provider actually charged — checked against the payment before marking it paid. */
  amount?: { amount: number; currency: string };
  failureReason?: string;
}

export interface PaymentProvider {
  readonly code: string;
  /** Currencies this provider can charge in. */
  supports(currency: string): boolean;
  /** False while credentials are missing or placeholders; the registry then falls back. */
  isReady?(): Promise<boolean>;
  createPayment(params: CreatePaymentParams): Promise<CreatePaymentResult>;
  refund(params: { providerReference?: string; providerPaymentId?: string; amount: Money }): Promise<{ ok: boolean; reference?: string }>;
  /** Verify signature and parse a provider webhook. Throws if the signature is invalid; null = event ignored. */
  parseWebhook?(headers: Record<string, string | undefined>, rawBody: string): Promise<ProviderWebhookResult | null>;
}

/**
 * MANUAL provider — the MVP default. No money is captured automatically: the customer
 * receives payment instructions (e.g. bank transfer or a payment link sent by the finance
 * team) and a FINANCE admin records the payment once funds are verified.
 */
export class ManualPaymentProvider implements PaymentProvider {
  readonly code = 'MANUAL';
  supports() {
    return true;
  }
  async createPayment(): Promise<CreatePaymentResult> {
    return { status: 'PENDING', nextAction: { type: 'INSTRUCTIONS', instructionsKey: 'payment.manual.instructions' } };
  }
  async refund() {
    // Refund is executed offline by finance; recording it is the admin's responsibility.
    return { ok: true };
  }
}

export class PaymentProviderRegistry {
  private providers = new Map<string, PaymentProvider>();
  constructor(
    providers: PaymentProvider[],
    private readonly defaultCode: string,
  ) {
    providers.forEach((p) => this.providers.set(p.code, p));
  }
  get(code?: string): PaymentProvider {
    const p = this.providers.get(code ?? this.defaultCode);
    if (!p) throw new Error(`Payment provider ${code} is not configured`);
    return p;
  }
  /** Provider instance of a specific type, if registered. */
  find<T extends PaymentProvider>(code: string): T | undefined {
    return this.providers.get(code) as T | undefined;
  }
  /**
   * The provider to charge `currency` with: the default provider when it supports the currency
   * and is ready (credentials configured), otherwise the first ready provider that does —
   * in practice MANUAL, so checkout never breaks while gateway keys are still placeholders.
   */
  async forCurrency(currency: string): Promise<PaymentProvider> {
    const ready = async (p: PaymentProvider) => p.supports(currency) && (p.isReady ? await p.isReady() : true);
    const def = this.providers.get(this.defaultCode);
    if (def && (await ready(def))) return def;
    for (const p of this.providers.values()) if (await ready(p)) return p;
    throw new Error(`No payment provider supports ${currency}`);
  }
  /** For the admin portal: which providers exist and whether each can take payments. */
  async status() {
    return Promise.all([...this.providers.values()].map(async (p) => ({ code: p.code, isDefault: p.code === this.defaultCode, ready: p.isReady ? await p.isReady() : true })));
  }
}
