/**
 * Company overheads: running costs that belong to the business, not to one customer's order
 * (packing materials, rent, utilities, software, marketing, professional fees). Internal records only.
 * Kept apart from order costs (expenses.ts), which are tied to a shopping request or shipment.
 */
export const OVERHEAD_CATEGORIES = ['SUPPLIES', 'RENT', 'UTILITIES', 'SOFTWARE', 'MARKETING', 'PROFESSIONAL_FEES', 'BANK_CHARGES', 'REPAIRS', 'OTHER'] as const;
export type OverheadCategory = (typeof OVERHEAD_CATEGORIES)[number];

export const OVERHEAD_CATEGORY_LABELS: Record<OverheadCategory, string> = {
  SUPPLIES: 'Packing materials & supplies (tapes, boxes)',
  RENT: 'Rent',
  UTILITIES: 'Utilities (electricity, internet, phone)',
  SOFTWARE: 'Software & subscriptions',
  MARKETING: 'Marketing',
  PROFESSIONAL_FEES: 'Professional fees (accountant, legal)',
  BANK_CHARGES: 'Bank charges',
  REPAIRS: 'Repairs & maintenance',
  OTHER: 'Other',
};

export const PAYMENT_MODES = ['CASH', 'UPI', 'BANK_TRANSFER', 'CARD'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];
export const PAYMENT_MODE_LABELS: Record<PaymentMode, string> = { CASH: 'Cash', UPI: 'UPI', BANK_TRANSFER: 'Bank transfer', CARD: 'Card' };

export interface OverheadReceipt {
  id: string;
  s3Key: string;
  contentType: string;
  uploadedAt: string;
  uploadedBy: string;
}

export interface Overhead {
  id: string;
  /** ACTIVE counts in totals; VOIDED stays on record (with the reason) but is left out. Entries are never deleted. */
  status: 'ACTIVE' | 'VOIDED';
  category: OverheadCategory;
  /** What was paid, GST included (paise). */
  amountInr: number;
  /** The GST part of the amount, for input tax credit (paise); 0 when none. */
  gstAmountInr: number;
  spentOn: string;
  description: string;
  vendor: string;
  vendorGstin?: string;
  billNumber?: string;
  paymentMode: PaymentMode;
  receipts: OverheadReceipt[];
  recordedBy: string;
  recordedByEmail?: string;
  voidedAt?: string;
  voidedBy?: string;
  voidReason?: string;
  createdAt: string;
  updatedAt: string;
  version: number;
}
