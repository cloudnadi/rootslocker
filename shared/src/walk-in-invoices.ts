import { exactGstInr, stateNameFromCode, type ChargeKind, type GstSettings, type TaxContext, type TaxInputLine } from './gst';
import type { QuotationLineCode } from './types';

/**
 * Walk-in invoices: GST invoices staff raise on demand for a customer who may have no account, for a pickup and
 * delivery or a shipment within India. Staff enter the customer's name, phone, the pickup and delivery addresses
 * (India only) and the charges; the invoice is numbered in the domestic (D) series with every other domestic invoice.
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

export const WALK_IN_PAYMENT_METHODS = ['CASH', 'UPI', 'CARD', 'BANK_TRANSFER'] as const;
export type WalkInPaymentMethod = (typeof WALK_IN_PAYMENT_METHODS)[number];
export const WALK_IN_PAYMENT_LABELS: Record<WalkInPaymentMethod, string> = { CASH: 'Cash', UPI: 'UPI', CARD: 'Card', BANK_TRANSFER: 'Bank transfer' };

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
  phone: string;
  pickup: IndianAddress;
  delivery: IndianAddress;
  /** Which address the customer is billed at: the sender's (pickup) or the recipient's (delivery). */
  billTo: 'PICKUP' | 'DELIVERY';
  paymentMethod: WalkInPaymentMethod;
  paymentReference?: string;
  /** Whether staff entered the charges including GST (taken out) or excluding it (added). */
  pricesIncludeGst: boolean;
  /** Staff member who raised it (email). */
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
