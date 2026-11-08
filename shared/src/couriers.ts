/** Couriers a customer can pick when registering an expected package. */
export const COURIERS = ['Delhivery', 'Blue Dart', 'DTDC', 'Ecom Express', 'India Post', 'Amazon', 'Flipkart/Ekart', 'Other'] as const;
export type Courier = (typeof COURIERS)[number];

/** File types accepted for a purchase invoice, and the size limit (bytes). */
export const INVOICE_TYPES: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
export const MAX_INVOICE_BYTES = 10 * 1024 * 1024;

/** How many packages can be registered in one submission. */
export const MAX_PACKAGES_PER_SUBMISSION = 10;
