import { INVOICE_TYPES, MAX_INVOICE_BYTES } from '@rootslocker/shared';

export type InvoiceError = 'type' | 'size' | 'empty';

/** Checks an invoice file before it is uploaded: PDF, JPG or PNG, 1 byte to 10 MB. */
export function invoiceFileError(file: { type: string; size: number }): InvoiceError | undefined {
  if (!INVOICE_TYPES[file.type]) return 'type';
  if (file.size <= 0) return 'empty';
  if (file.size > MAX_INVOICE_BYTES) return 'size';
  return undefined;
}

export interface PackageDraft {
  seller: string;
  orderNumber: string;
  trackingNumber: string;
  courier: string;
  expectedDeliveryDate: string;
  productDescription: string;
  value: string;
  packageCount: string;
  invoice?: { key: string; name: string };
}

export const emptyPackage = (): PackageDraft => ({ seller: '', orderNumber: '', trackingNumber: '', courier: '', expectedDeliveryDate: '', productDescription: '', value: '', packageCount: '1' });

/** The request body for one package. */
export function packagePayload(d: PackageDraft, check?: { hsCode?: string; category?: string; confidence?: string }) {
  const value = Number(d.value);
  return {
    seller: d.seller.trim(),
    orderNumber: d.orderNumber.trim() || undefined,
    trackingNumber: d.trackingNumber.trim() || undefined,
    courier: d.courier || undefined,
    invoiceKey: d.invoice?.key,
    expectedDeliveryDate: d.expectedDeliveryDate || undefined,
    productDescription: d.productDescription.trim(),
    estimatedValue: value > 0 ? { amount: Math.round(value * 100), currency: 'INR' } : undefined,
    packageCount: Number(d.packageCount || 1),
    shipCheck: check ? { hsCode: check.hsCode, category: check.category, confidence: check.confidence } : undefined,
  };
}
