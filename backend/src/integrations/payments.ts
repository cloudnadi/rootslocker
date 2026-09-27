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
  paymentId: string;
  status: PaymentStatus;
  providerReference?: string;
}

export interface PaymentProvider {
  readonly code: string;
  /** Currencies this provider can charge in. */
  supports(currency: string): boolean;
  createPayment(params: CreatePaymentParams): Promise<CreatePaymentResult>;
  refund(params: { providerReference?: string; amount: Money }): Promise<{ ok: boolean; reference?: string }>;
  /** Verify signature and parse a provider webhook. Throws if the signature is invalid. */
  parseWebhook?(headers: Record<string, string | undefined>, rawBody: string): Promise<ProviderWebhookResult>;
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
  forCurrency(currency: string): PaymentProvider {
    const def = this.get();
    if (def.supports(currency)) return def;
    const alt = [...this.providers.values()].find((p) => p.supports(currency));
    if (!alt) throw new Error(`No payment provider supports ${currency}`);
    return alt;
  }
}
