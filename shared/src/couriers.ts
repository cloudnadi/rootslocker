/**
 * Courier master data: the couriers a customer can pick when registering an expected package. The list is
 * edited by administrators (Admin → Couriers) and lives in the platform configuration; DEFAULT_COURIERS is
 * only the starting list.
 */
export interface CourierConfig {
  /** Stable identifier stored on items (upper case letters, digits and underscores). */
  code: string;
  /** Name shown to customers. */
  name: string;
  /** Hidden from the customer's list when false; items that already use it keep showing its name. */
  enabled: boolean;
  /** Tracking page for this courier; `{{tracking}}` is replaced by the tracking number. */
  trackingUrl?: string;
}

/** Tracking pages are left for the administrator to enter (Admin → Couriers); this list does not guess them. */
export const DEFAULT_COURIERS: CourierConfig[] = [
  { code: 'DELHIVERY', name: 'Delhivery', enabled: true },
  { code: 'BLUE_DART', name: 'Blue Dart', enabled: true },
  { code: 'DTDC', name: 'DTDC', enabled: true },
  { code: 'ECOM_EXPRESS', name: 'Ecom Express', enabled: true },
  { code: 'INDIA_POST', name: 'India Post', enabled: true },
  { code: 'AMAZON', name: 'Amazon', enabled: true },
  { code: 'FLIPKART_EKART', name: 'Flipkart/Ekart', enabled: true },
  { code: 'OTHER', name: 'Other', enabled: true },
];

/** The tracking link for a courier and tracking number, or undefined when the courier has no tracking page. */
export function courierTrackingUrl(courier: Pick<CourierConfig, 'trackingUrl'> | undefined, trackingNumber?: string): string | undefined {
  if (!courier?.trackingUrl || !trackingNumber?.trim()) return undefined;
  return courier.trackingUrl.replace('{{tracking}}', encodeURIComponent(trackingNumber.trim()));
}

/** Finds a courier by code, or by name (older items stored the name). */
export function findCourier(couriers: CourierConfig[], value?: string): CourierConfig | undefined {
  if (!value) return undefined;
  const v = value.trim().toLowerCase();
  return couriers.find((c) => c.code.toLowerCase() === v || c.name.toLowerCase() === v);
}

/** File types accepted for a purchase invoice, and the size limit (bytes). */
export const INVOICE_TYPES: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
export const MAX_INVOICE_BYTES = 10 * 1024 * 1024;

/** How many packages can be registered in one submission. */
export const MAX_PACKAGES_PER_SUBMISSION = 10;
