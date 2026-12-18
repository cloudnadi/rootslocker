import { exactGstInr, stateNameFromCode, type ChargeKind, type GstSettings, type InvoiceLine, type InvoiceTotals, type TaxContext, type TaxInputLine } from './gst';
import type { BaseEntity, ProviderCheckout, QuotationLineCode } from './types';

/**
 * Walk-in quotes and invoices, for a customer who may have no account: a pickup and delivery or a shipment within
 * India. Staff enter the customer's name, phone, the pickup and delivery addresses (India only) and the charges, and
 * send the customer a quote with a payment link. Once it is paid (online, or recorded by staff) the GST invoice is
 * issued, numbered in the domestic (D) series with every other domestic invoice, e-mailed and downloadable.
 */

/** The `userId` every walk-in invoice is stored under: they belong to no customer account. */
export const WALK_IN_OWNER = 'WALK_IN';

/** An address in India: a pickup or delivery address on a walk-in invoice. */
export interface IndianAddress {
  line1: string;
  line2?: string;
  city: string;
  /** Two-digit GST state code, e.g. "32" for Kerala. */
  stateCode: string;
  /** Six-digit PIN code. */
  pincode: string;
}

export const PIN_CODE_PATTERN = /^[1-9]\d{5}$/;

/** What staff can charge for on a walk-in invoice, with the quotation line type and kind of charge (GST) behind each. */
export const WALK_IN_SERVICES = {
  PICKUP_DELIVERY: { label: 'Pickup and delivery', code: 'LOCAL_PICKUP', kind: 'LOCAL_PICKUP' },
  DOMESTIC_SHIPPING: { label: 'Shipping within India (courier)', code: 'DOMESTIC_SHIPPING', kind: 'DOMESTIC_COURIER' },
  PACKING: { label: 'Packing', code: 'PACKAGING', kind: 'REPACKING' },
  OTHER: { label: 'Other service', code: 'OTHER', kind: 'OTHER' },
} as const satisfies Record<string, { label: string; code: QuotationLineCode; kind: ChargeKind }>;
export type WalkInService = keyof typeof WALK_IN_SERVICES;
export const WALK_IN_SERVICE_TYPES = Object.keys(WALK_IN_SERVICES) as WalkInService[];

/** Ways staff can record a payment taken in person. */
export const WALK_IN_PAYMENT_METHODS = ['CASH', 'UPI', 'CARD', 'BANK_TRANSFER'] as const;
/** Every way a walk-in quote can be paid: in person, or online through the payment link. */
export type WalkInPaymentMethod = (typeof WALK_IN_PAYMENT_METHODS)[number] | 'ONLINE';
export const WALK_IN_PAYMENT_LABELS: Record<WalkInPaymentMethod, string> = { CASH: 'Cash', UPI: 'UPI', CARD: 'Card', BANK_TRANSFER: 'Bank transfer', ONLINE: 'Paid online' };

/** Days a payment link stays valid unless staff choose otherwise. */
export const WALK_IN_QUOTE_DEFAULT_DAYS = 7;

export type WalkInQuoteStatus = 'AWAITING_PAYMENT' | 'PAID' | 'CANCELLED';
/** What staff and the customer see: an unpaid quote past its date shows as EXPIRED. */
export type WalkInQuoteDisplayStatus = WalkInQuoteStatus | 'EXPIRED';

/** A quote with a payment link, for a walk-in customer. */
export interface WalkInQuote extends BaseEntity {
  /** "WI-7K3M9Q": printed on the quote and, once paid, on the invoice. */
  reference: string;
  status: WalkInQuoteStatus;
  customer: { name: string; phone: string; email?: string; gstin?: string };
  pickup: IndianAddress;
  delivery: IndianAddress;
  billTo: 'PICKUP' | 'DELIVERY';
  lines: WalkInLine[];
  pricesIncludeGst: boolean;
  /** The GST worked out when the quote was made: what the invoice will show. */
  tax: { lines: InvoiceLine[]; totals: InvoiceTotals; supply: string; placeOfSupply: string };
  /** What the customer pays, INR paise (tax.totals.total). */
  amountInr: number;
  /** The end of the day (IST) the payment link works until. */
  validUntil: string;
  /** The secret in the payment link. Only staff see it (to share the link); the public page needs it. */
  payToken: string;
  createdBy: string;
  /** The online checkout, once the customer has started paying (a Razorpay order). */
  checkout?: ProviderCheckout;
  payment?: { method: WalkInPaymentMethod; reference?: string; providerPaymentId?: string; paidAt: string; recordedBy?: string };
  invoiceId?: string;
  invoiceNumber?: string;
  /** Where the invoice was e-mailed, last first. */
  invoiceEmailedTo?: string[];
  cancelledAt?: string;
  cancelledBy?: string;
}

/** The quote's status as shown: unpaid and past its date = EXPIRED. */
export function walkInQuoteStatus(q: Pick<WalkInQuote, 'status' | 'validUntil'>, now: Date): WalkInQuoteDisplayStatus {
  return q.status === 'AWAITING_PAYMENT' && now.getTime() > Date.parse(q.validUntil) ? 'EXPIRED' : q.status;
}

/** The payment page for a quote (path and query on the website). */
export const walkInPayPath = (q: Pick<WalkInQuote, 'id' | 'payToken'>) => `/pay/?q=${encodeURIComponent(q.id)}&t=${encodeURIComponent(q.payToken)}`;

/** A charge as staff enter it: INR paise, including or excluding GST as the invoice says. */
export interface WalkInLine {
  service: WalkInService;
  /** What is printed on the invoice; the service's label when empty. */
  description?: string;
  amountInr: number;
}

/** What only a walk-in invoice carries (stored on the invoice). */
export interface WalkInInvoiceDetails {
  /** Staff reference printed as the order, e.g. "WI-7K3M9Q". */
  reference: string;
  /** The quote it was issued for (invoices issued before quotes existed have none). */
  quoteId?: string;
  phone: string;
  pickup: IndianAddress;
  delivery: IndianAddress;
  /** Which address the customer is billed at: the sender's (pickup) or the recipient's (delivery). */
  billTo: 'PICKUP' | 'DELIVERY';
  paymentMethod: WalkInPaymentMethod;
  paymentReference?: string;
  /** Whether staff entered the charges including GST (taken out) or excluding it (added). */
  pricesIncludeGst: boolean;
  /** Staff member who raised the quote (email). */
  issuedBy: string;
}

/** "12 MG Road, Kochi, Kerala 682001". */
export function formatIndianAddress(a: IndianAddress): string {
  return [a.line1, a.line2, a.city, `${stateNameFromCode(a.stateCode) ?? a.stateCode} ${a.pincode}`].filter((s) => s && s.trim()).join(', ');
}

/** The tax context of a walk-in invoice: a customer in India at the billed address's state, with their GSTIN if registered. */
export function walkInTaxContext(billedAt: IndianAddress, gstin?: string): TaxContext {
  return { customer: { country: 'IN', stateCode: billedAt.stateCode, ...(gstin ? { gstin } : {}) } };
}

/**
 * The lines to tax. Prices including GST are taxed as they are (the GST is taken out of each line, as for Shop prices);
 * prices excluding it get a tax line of exactly the GST the invoice will charge, so the invoice adds it on top.
 */
export function walkInTaxInput(lines: WalkInLine[], g: GstSettings, ctx: TaxContext, pricesIncludeGst: boolean): TaxInputLine[] {
  const input: TaxInputLine[] = lines.map((l) => {
    const s = WALK_IN_SERVICES[l.service];
    return { code: s.code, kind: s.kind, description: l.description?.trim() || s.label, amount: l.amountInr };
  });
  if (pricesIncludeGst) return input;
  const gst = exactGstInr(input, g, ctx);
  return gst > 0 ? [...input, { code: 'TAX', description: 'GST', amount: gst }] : input;
}
