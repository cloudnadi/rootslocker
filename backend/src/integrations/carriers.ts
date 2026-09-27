import type { CarrierConfig, ShipmentStatus } from '@rootslocker/shared';

/**
 * Carrier abstraction — no courier is hard-coded. Every configured carrier gets a
 * `ManualCarrierAdapter` (admin enters label/tracking data). API integrations for DHL,
 * FedEx, UPS or India Post implement the same interface and are registered by code.
 */
export interface CarrierTrackingUpdate {
  status: ShipmentStatus;
  description: string;
  location?: string;
  occurredAt: string;
}

export interface CarrierAdapter {
  readonly code: string;
  readonly supportsApi: boolean;
  trackingUrl(trackingNumber: string): string | undefined;
  /** Future: create label via carrier API. Manual adapters return undefined. */
  createLabel?(params: { shipmentId: string; weightGrams: number }): Promise<{ trackingNumber: string; labelKey: string }>;
  /** Future: poll tracking via carrier API. */
  fetchTracking?(trackingNumber: string): Promise<CarrierTrackingUpdate[]>;
}

const PUBLIC_TRACKING_URLS: Record<string, (n: string) => string> = {
  DHL: (n) => `https://www.dhl.com/global-en/home/tracking/tracking-express.html?tracking-id=${encodeURIComponent(n)}`,
  FEDEX: (n) => `https://www.fedex.com/fedextrack/?trknbr=${encodeURIComponent(n)}`,
  UPS: (n) => `https://www.ups.com/track?tracknum=${encodeURIComponent(n)}`,
  INDIA_POST: () => 'https://www.indiapost.gov.in/',
};

export class ManualCarrierAdapter implements CarrierAdapter {
  readonly supportsApi = false;
  constructor(readonly code: string) {}
  trackingUrl(trackingNumber: string) {
    return PUBLIC_TRACKING_URLS[this.code]?.(trackingNumber);
  }
}

export class CarrierRegistry {
  private adapters = new Map<string, CarrierAdapter>();
  register(adapter: CarrierAdapter) {
    this.adapters.set(adapter.code, adapter);
    return this;
  }
  resolve(code: string, configs: CarrierConfig[]): CarrierAdapter | undefined {
    if (!configs.some((c) => c.code === code && c.enabled)) return undefined;
    return this.adapters.get(code) ?? new ManualCarrierAdapter(code);
  }
}
