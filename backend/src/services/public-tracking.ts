import { z } from 'zod';
import { getCountry } from '@rootslocker/shared';
import { notFound } from '../lib/errors';
import { parse } from '../lib/validation';
import { publicTrackingUrl } from '../integrations/carriers';
import type { Deps } from './context';
import { buildTimeline, customerEvents } from './shipments';

/**
 * Public shipment tracking: anyone with the RootsLocker shipment number AND the destination postcode can see the
 * shipment's progress, so a gift recipient can follow a parcel without the sender's login.
 *
 * Both values must match, and a wrong number and a wrong postcode get the same "not found" answer, so the endpoint
 * cannot be used to find out which shipment numbers exist. The answer carries no personal data: no names, no
 * address beyond the country, no items and no prices; staff notes appear only where staff marked them for the customer.
 */
export const publicTrackingInput = z.object({
  shipmentNumber: z.string().trim().min(4).max(20),
  postalCode: z.string().trim().max(20).default(''),
});

/** "sw1a 1aa" and "SW1A-1AA" compare equal: case, spaces and hyphens are ignored. */
export const normalizePostcode = (p: string | undefined) => (p ?? '').replace(/[\s-]/g, '').toUpperCase();

/** "sh abc123", "SH-ABC123" and "shabc123" all mean SH-ABC123. */
export function normalizeShipmentNumber(n: string): string {
  const compact = n.replace(/[\s-]/g, '').toUpperCase();
  return /^SH[0-9A-Z]{6}$/.test(compact) ? `SH-${compact.slice(2)}` : compact;
}

export async function trackShipmentPublic(deps: Deps, input: unknown) {
  const data = parse(publicTrackingInput, input);
  const shipment = await deps.repos.shipments.findByNumber(normalizeShipmentNumber(data.shipmentNumber));
  const expected = normalizePostcode(shipment?.destinationAddress.postalCode);
  // A destination without postcodes (e.g. Hong Kong) is matched by an empty postcode.
  if (!shipment || expected !== normalizePostcode(data.postalCode)) throw notFound('Shipment');

  const config = await deps.repos.config.get();
  const events = await deps.repos.shipments.events.list(shipment.id, false);
  const carrier = config.carriers.find((c) => c.code === shipment.carrierCode);
  const adapter = shipment.carrierCode ? deps.carriers.resolve(shipment.carrierCode, config.carriers) : undefined;
  return {
    shipmentNumber: shipment.shipmentNumber,
    status: shipment.status,
    itemCount: shipment.itemIds.length,
    destinationCountry: shipment.destinationAddress.country,
    destinationCountryName: getCountry(shipment.destinationAddress.country)?.name ?? shipment.destinationAddress.country,
    carrierName: carrier?.name,
    trackingNumber: shipment.trackingNumber,
    trackingUrl: shipment.trackingNumber ? adapter?.trackingUrl(shipment.trackingNumber) ?? publicTrackingUrl(shipment.carrierCode, shipment.trackingNumber) : undefined,
    estimatedDeliveryDays: shipment.estimatedDeliveryDays,
    timeline: buildTimeline(events, shipment.status),
    events: customerEvents(events)
      .slice()
      .reverse()
      .map((e) => ({ id: e.id, status: e.status, milestone: e.milestone, description: e.description, location: e.location, occurredAt: e.occurredAt })),
  };
}
