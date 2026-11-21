import { estimateConsolidatedDimensions, estimateInternationalShipping, type Dimensions, type PlatformConfig, type Shipment, type ShipmentTerms } from '@rootslocker/shared';
import type { Deps } from './context';

/**
 * What a customer is paying for on a shipment: carrier, service level, transit estimate and package
 * dimensions. Order of preference for each value: what the quotation states, what the shipment
 * already has, then the estimate made when the shipment was requested (rate card and item sizes).
 * A value that none of these can supply stays undefined (the customer is told when it will be known).
 */
export async function resolveShipmentTerms(deps: Deps, shipment: Shipment, quoted: ShipmentTerms = {}, config?: PlatformConfig): Promise<ShipmentTerms> {
  const cfg = config ?? (await deps.repos.config.get());
  const itemDims = (await Promise.all(shipment.itemIds.map((id) => deps.repos.items.get(id)))).flatMap((i) => (i?.dimensions ? [i.dimensions] : []));
  const dimensions: Dimensions | undefined = quoted.packageDimensions ?? shipment.packedDimensions ?? estimateConsolidatedDimensions(itemDims);
  const weight = shipment.packedWeightGrams ?? shipment.totalWeightGrams;

  const carrierCode = quoted.carrierCode ?? shipment.carrierCode ?? shipment.estimate?.carrierCode;
  const options = estimateInternationalShipping({ weightGrams: weight, dimensions, country: shipment.destinationAddress.country }, cfg.carriers);
  const option = options.find((o) => o.carrierCode === carrierCode) ?? (carrierCode ? undefined : options[0]);
  const carrier = cfg.carriers.find((c) => c.code === (carrierCode ?? option?.carrierCode));

  return {
    carrierCode: carrierCode ?? option?.carrierCode,
    serviceLevel: quoted.serviceLevel ?? shipment.serviceLevel ?? option?.serviceLevel ?? carrier?.serviceLevels[0]?.code,
    estimatedDeliveryDays: quoted.estimatedDeliveryDays ?? shipment.estimatedDeliveryDays ?? option?.estimatedDays,
    packageDimensions: dimensions,
  };
}

/** The shipment fields these terms fill in (never overwrites a package size an admin measured). */
export function termsToShipmentChanges(shipment: Shipment, t: ShipmentTerms): Partial<Shipment> {
  return {
    ...(t.carrierCode ? { carrierCode: t.carrierCode } : {}),
    ...(t.serviceLevel ? { serviceLevel: t.serviceLevel } : {}),
    ...(t.estimatedDeliveryDays ? { estimatedDeliveryDays: t.estimatedDeliveryDays } : {}),
    ...(t.packageDimensions && !shipment.packedDimensions ? { packedDimensions: t.packageDimensions } : {}),
  };
}
