import { z } from 'zod';
import {
  effectiveStatus,
  isNotShippable,
  SHIPMENT_NEXT_ACTION,
  SHIPMENT_STATUSES,
  SHIPMENT_STATUS_MILESTONE,
  SHIPMENT_TRANSITIONS,
  TRACKING_MILESTONES,
  assertTransition,
  buildRepackPreview,
  canPrintShipmentLabel,
  forwardingFeeFor,
  isRepackSelected,
  repackFeeLines,
  repackFeeTotal,
  repackWeightDelta,
  checkRestrictions,
  estimateConsolidatedDimensions,
  estimateInternationalShipping,
  type LockerItem,
  type RepackSelection,
  type LockerItemStatus,
  type Money,
  type Shipment,
  type ShipmentSource,
  type PlatformConfig,
  type ShipmentStatus,
  type TrackingEvent,
  SUPPORTED_DESTINATION_CODES,
} from '@rootslocker/shared';
import { badRequest } from '../lib/errors';
import { humanRef, newId } from '../lib/ids';
import { dimensions, parse, text } from '../lib/validation';
import { audit } from './audit';
import type { Actor, AdminActor, Deps } from './context';
import { publicTrackingUrl } from '../integrations/carriers';
import { notify } from './notifications';
import { getActiveProfile } from './profile';
import { subjectCompleted } from './rewards-hooks';

const repackOptionsInput = z.object({
  removeSellerBoxes: z.boolean().optional(),
  /** Locker items that get extra protection (a fee applies per item). */
  fragileItemIds: z.array(z.string().min(1)).max(50).optional(),
  giftPreparation: z.boolean().optional(),
});

/** What the customer chose: the options object, or the older single "repack" yes/no (which meant removing seller boxes). */
const selectionOf = (d: { repack?: boolean; repackOptions?: z.infer<typeof repackOptionsInput> }): RepackSelection => ({
  removeSellerBoxes: d.repackOptions?.removeSellerBoxes ?? d.repack ?? false,
  fragileItemIds: [...new Set(d.repackOptions?.fragileItemIds ?? [])],
  giftPreparation: d.repackOptions?.giftPreparation ?? false,
});

const consolidationInput = z.object({
  itemIds: z.array(z.string().min(1)).min(1).max(50),
  addressId: z.string().min(1),
  /** Older clients: remove the seller boxes. */
  repack: z.boolean().default(false),
  repackOptions: repackOptionsInput.optional(),
  /** Which kind of shipping the customer would like quoted. */
  servicePreference: z.enum(['ECONOMY', 'EXPRESS', 'EITHER']).default('EITHER'),
  insuranceInterest: z.boolean().default(false),
  notes: text(1000).optional(),
  acknowledgeWarnings: z.boolean().default(false),
});

/** Customer: preview weight/dimensions/estimate for a selection of locker items. */
/** The platform shipping handling rule (% of the carrier charge, minimum); a carrier's own % replaces the platform %. */
const handlingRuleOf = (config: { shippingHandlingFeePct: number; shippingHandlingFeeMinInr: number }) => ({ pct: config.shippingHandlingFeePct, minInr: config.shippingHandlingFeeMinInr });

export async function estimateSelection(deps: Deps, userId: string, input: unknown) {
  const data = parse(consolidationInput.pick({ itemIds: true, repack: true, repackOptions: true }).extend({ country: z.string().length(2).optional() }), input);
  const profile = await deps.repos.users.getOrThrow(userId);
  const config = await deps.repos.config.get();
  const items = await Promise.all(data.itemIds.map((id) => deps.repos.items.getOwned(id, userId, 'Item')));
  const country = (data.country ?? profile.country).toUpperCase();
  const weight = items.reduce((s, i) => s + (i.weightGrams ?? 0), 0);
  const dims = estimateConsolidatedDimensions(items.flatMap((i) => (i.dimensions ? [i.dimensions] : [])));
  const restrictions = items.map((i) => ({
    itemId: i.id,
    productName: i.productName,
    ...withShipCheck(checkRestrictions({ flags: i.restrictionFlags, eligibility: i.shippingEligibility, destinationCountry: country, countryRestrictions: config.countryRestrictions }), i.shipCheck),
  }));
  const repack = buildRepackPreview({
    items: items.map((i) => ({ id: i.id, weightGrams: i.weightGrams, fragile: i.restrictionFlags.includes('FRAGILE') })),
    selection: selectionOf(data),
    config,
    carriers: config.carriers,
    country,
    dimensions: dims,
    handling: handlingRuleOf(config),
  });
  // Each option carries the handling fee and the shipping charge (carrier + handling), as the calculator shows it.
  const shippingOptions = estimateInternationalShipping({ weightGrams: weight, dimensions: dims, country }, config.carriers, handlingRuleOf(config));
  return {
    country,
    itemCount: items.length,
    totalWeightGrams: weight,
    estimatedDimensions: dims,
    packagingFeeInr: forwardingFeeFor(config),
    repackFeeInr: config.repackFeeInr,
    repack,
    shippingOptions,
    restrictions,
    disclaimerKey: 'shipping.estimate.disclaimer',
  };
}

/** Adds the "Can I ship this?" ❌ warning to an item's restriction check. */
function withShipCheck<T extends { warningKeys: string[] }>(check: T, shipCheck: LockerItem['shipCheck']): T {
  return isNotShippable(effectiveStatus(shipCheck)) ? { ...check, warningKeys: [...check.warningKeys, 'restriction.warning.SHIP_CHECK_NOT_SHIPPABLE'] } : check;
}

/** Customers never see how a shipment was requested or which staff member requested it. */
function forCustomer<T extends Shipment>(s: T): Omit<T, 'requestSource' | 'createdByStaff' | 'submissionKey'> {
  const { requestSource: _s, createdByStaff: _c, submissionKey: _k, ...rest } = s;
  return rest;
}

/** Who a shipment is being requested by, when that is not the customer. Set by code, never read from the request body. */
interface StaffOrigin {
  source: Exclude<ShipmentSource, 'customer_portal'>;
  staff: AdminActor;
  submissionKey: string;
  notifyCustomer: boolean;
}

/** The customer's own request (POST /me/consolidations). */
export async function requestConsolidation(deps: Deps, userId: string, input: unknown, actor: Actor) {
  const res = await createConsolidation(deps, userId, input, actor);
  return res.shipment ? { shipment: forCustomer(res.shipment) as Shipment } : res;
}

export const adminCreateShipmentInput = consolidationInput.extend({
  /** The customer the shipment is for. Checked against the customer records; never trusted as-is. */
  customerId: z.string().min(1).max(100),
  /** Generated once per form by the browser; submitting the same key again returns the shipment already created. */
  submissionKey: z.string().min(8).max(100),
  notifyCustomer: z.boolean().default(false),
});

/**
 * Staff: request shipping for a customer who contacted us another way. The customer's own items and saved address are
 * used and every check the customer would meet applies (items stored in the locker, country and restriction rules,
 * "Can I ship this?" warnings that must be acknowledged). The customer still approves and pays the quotation.
 */
export async function adminCreateShipmentForCustomer(deps: Deps, input: unknown, actor: AdminActor) {
  const { customerId, submissionKey, notifyCustomer, ...body } = parse(adminCreateShipmentInput, input);
  if (!(await deps.repos.users.get(customerId))) throw badRequest('Choose an existing customer for this shipment.');
  // A double click, a retry or a second tab sends the same key: return what was created the first time.
  const earlier = (await deps.repos.shipments.listAllByOwner(customerId)).find((s) => s.submissionKey === submissionKey);
  if (earlier) return { shipment: earlier, duplicate: true, customerNotified: false };
  const res = await createConsolidation(deps, customerId, body, actor, { source: 'admin_created', staff: actor, submissionKey, notifyCustomer });
  if (!res.shipment) return res;
  await audit(deps, actor, 'shipment.created_on_behalf', { type: 'SHIPMENT', id: res.shipment.id, userId: customerId }, undefined, {
    shipmentNumber: res.shipment.shipmentNumber,
    requestSource: 'admin_created',
    customerId,
    items: res.shipment.itemIds.length,
    notifyCustomer,
  });
  return { shipment: res.shipment, duplicate: false, customerNotified: notifyCustomer };
}

/**
 * The one place a shipment is requested, for the customer and for staff acting on their behalf, so the checks,
 * the reference number, the first status, the items' status and the tracking event are the same.
 */
async function createConsolidation(deps: Deps, userId: string, input: unknown, actor: Actor, staffOrigin?: StaffOrigin) {
  const data = parse(consolidationInput, input);
  const profile = await getActiveProfile(deps, userId);
  const config = await deps.repos.config.get();
  const address = await deps.repos.addresses.getOwned(data.addressId, userId, 'Address');
  if (!SUPPORTED_DESTINATION_CODES.includes(address.country)) throw badRequest('We do not ship to this country yet');
  const uniqueIds = [...new Set(data.itemIds)];
  const items = await Promise.all(uniqueIds.map((id) => deps.repos.items.getOwned(id, userId, 'Item')));
  const notReady = items.filter((i) => i.status !== 'STORED');
  if (notReady.length) throw badRequest('Only items stored in your locker can be shipped');

  const warnings = new Set<string>();
  const flagged = new Set<string>();
  for (const i of items) {
    const check = checkRestrictions({ flags: i.restrictionFlags, eligibility: i.shippingEligibility, destinationCountry: address.country, countryRestrictions: config.countryRestrictions });
    if (!check.canProceed) throw badRequest(`"${i.productName}" cannot be shipped to ${address.country}`);
    check.warningKeys.forEach((w) => warnings.add(w));
    check.flags.forEach((f) => flagged.add(f));
  }
  // "Can I ship this?" says ❌ for some items: warn before confirming (never removed silently).
  const notShippable = items.filter((i) => isNotShippable(effectiveStatus(i.shipCheck))).map((i) => ({ id: i.id, productName: i.productName, status: effectiveStatus(i.shipCheck)! }));
  if (notShippable.length) warnings.add('restriction.warning.SHIP_CHECK_NOT_SHIPPABLE');
  if (warnings.size && !data.acknowledgeWarnings) return { requiresAcknowledgement: true, warningKeys: [...warnings], notShippable };

  const selection = selectionOf(data);
  const protectedIds = selection.fragileItemIds;
  if (protectedIds.some((id) => !uniqueIds.includes(id))) throw badRequest('Extra protection can only be added to items in this shipment');

  const weight = items.reduce((s, i) => s + (i.weightGrams ?? 0), 0);
  const dims = estimateConsolidatedDimensions(items.flatMap((i) => (i.dimensions ? [i.dimensions] : [])));
  const [cheapest] = estimateInternationalShipping({ weightGrams: weight, dimensions: dims, country: address.country }, config.carriers, handlingRuleOf(config));
  const now = deps.clock.now().toISOString();
  const shipment: Shipment = {
    id: newId(),
    shipmentNumber: humanRef('SH'),
    userId,
    lockerId: profile.lockerId!,
    status: 'CONSOLIDATION_REQUESTED',
    itemIds: uniqueIds,
    destinationAddress: {
      label: address.label,
      name: address.name,
      line1: address.line1,
      line2: address.line2,
      city: address.city,
      region: address.region,
      postalCode: address.postalCode,
      country: address.country,
      phone: address.phone,
    },
    customerNotes: data.notes,
    repackRequested: isRepackSelected(selection),
    ...(isRepackSelected(selection)
      ? {
          repackOptions: {
            ...selection,
            // What the customer was shown when they chose: the fees come from the pricing configuration at this moment.
            estimatedFeeInr: repackFeeTotal(repackFeeLines(selection, uniqueIds, config)),
            estimatedWeightDeltaGrams: repackWeightDelta(selection, items, config.repackEffects),
          },
        }
      : {}),
    servicePreference: data.servicePreference,
    insuranceInterest: data.insuranceInterest,
    totalWeightGrams: weight,
    estimate: cheapest ? { amountInr: cheapest.amountInr, carrierCode: cheapest.carrierCode, ...(cheapest.handlingFeeInr !== undefined ? { handlingFeeInr: cheapest.handlingFeeInr } : {}) } : undefined,
    restrictionWarnings: [...flagged] as Shipment['restrictionWarnings'],
    ...(staffOrigin ? { requestSource: staffOrigin.source, createdByStaff: { id: staffOrigin.staff.id, email: staffOrigin.staff.email }, submissionKey: staffOrigin.submissionKey } : {}),
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  // The shipment number must be unique (it is the public tracking key). A clash is very unlikely; on one, draw a new number.
  for (let attempt = 0; ; attempt++) {
    try {
      await deps.repos.shipments.create(shipment);
      break;
    } catch (err) {
      if ((err as Error).name !== 'VersionConflictError' || attempt >= 2) throw err;
      shipment.shipmentNumber = humanRef('SH');
    }
  }
  for (const i of items) {
    await deps.repos.items.save({ ...i, status: 'CONSOLIDATION_REQUESTED', shipmentId: shipment.id });
  }
  await addTrackingEvent(deps, shipment, 'CONSOLIDATION_REQUESTED', 'Shipping request received', 'SYSTEM');
  await audit(deps, actor, 'shipment.requested', { type: 'SHIPMENT', id: shipment.id, userId }, undefined, { items: uniqueIds.length });
  if (!staffOrigin || staffOrigin.notifyCustomer) await notify(deps, userId, 'SHIPMENT_CREATED', { shipmentNumber: shipment.shipmentNumber }, `/account/shipments/view/?id=${shipment.id}`);
  return { shipment };
}

export async function addTrackingEvent(
  deps: Deps,
  shipment: Shipment,
  status: ShipmentStatus,
  description: string,
  source: TrackingEvent['source'],
  location?: string,
  occurredAt?: string,
  flags: Pick<TrackingEvent, 'customerVisible' | 'noteOnly'> = {},
) {
  const ev: TrackingEvent = {
    id: newId(),
    shipmentId: shipment.id,
    status,
    milestone: SHIPMENT_STATUS_MILESTONE[status],
    description,
    location,
    occurredAt: occurredAt ?? deps.clock.now().toISOString(),
    source,
    ...(flags.customerVisible ? { customerVisible: true } : {}),
    ...(flags.noteOnly ? { noteOnly: true } : {}),
  };
  await deps.repos.shipments.events.add(shipment.id, ev);
  return ev;
}

/**
 * Changes a shipment's status from other workflows (quotation sent/approved, payment recorded)
 * and records the matching tracking event so the customer timeline stays complete.
 */
export async function transitionShipment(deps: Deps, shipment: Shipment, status: ShipmentStatus, changes: Partial<Shipment> = {}, description?: string) {
  if (shipment.status !== status) assertTransition('Shipment', SHIPMENT_TRANSITIONS, shipment.status, status);
  const saved = await deps.repos.shipments.save({ ...shipment, ...changes, status });
  if (shipment.status !== status && status === 'DELIVERED') await subjectCompleted(deps, saved.orderId);
  if (shipment.status !== status) {
    await addTrackingEvent(deps, saved, status, description ?? `Status updated to ${status.replace(/_/g, ' ').toLowerCase()}`, 'SYSTEM');
  }
  return saved;
}

/** Builds the customer-facing milestone timeline from stored tracking events. */
export function buildTimeline(events: TrackingEvent[], status: ShipmentStatus) {
  const reached = new Map<string, string>();
  for (const e of events) if (e.milestone && !reached.has(e.milestone)) reached.set(e.milestone, e.occurredAt);
  const currentMilestone = SHIPMENT_STATUS_MILESTONE[status];
  return TRACKING_MILESTONES.map((m) => ({
    milestone: m,
    reachedAt: reached.get(m),
    current: m === currentMilestone,
  }));
}

export async function listCustomerShipments(deps: Deps, userId: string) {
  return (await deps.repos.shipments.listAllByOwner(userId)).map((s) => ({ ...forCustomer(s), nextAction: SHIPMENT_NEXT_ACTION[s.status] }));
}

/**
 * What the customer pays for this shipment, from the strongest source available: the payment actually
 * received, else the order they approved, else the active quotation, else our estimate.
 */
export async function shipmentPrice(deps: Deps, shipment: Shipment): Promise<{ kind: 'PAID' | 'ORDERED' | 'QUOTED' | 'ESTIMATED'; amount: Money; paidAt?: string; reference?: string } | undefined> {
  const orders = shipment.orderId ? [await deps.repos.orders.get(shipment.orderId)] : await deps.repos.orders.listAllByOwner(shipment.userId);
  const order = orders.find((o) => o && (shipment.orderId ? true : o.subjectType === 'SHIPMENT' && o.subjectId === shipment.id));
  if (order) {
    const payments = (await deps.repos.payments.listAllByOwner(shipment.userId)).filter((p) => p.orderId === order.id && (p.status === 'PAID' || p.status === 'PARTIALLY_REFUNDED'));
    const paid = payments.sort((a, b) => (b.paidAt ?? '').localeCompare(a.paidAt ?? ''))[0];
    if (paid) return { kind: 'PAID', amount: paid.amount, paidAt: paid.paidAt, reference: paid.paymentId };
    return { kind: 'ORDERED', amount: order.amount, reference: order.orderNumber };
  }
  const quotation = shipment.activeQuotationId ? await deps.repos.quotations.get(shipment.activeQuotationId) : undefined;
  if (quotation) return { kind: 'QUOTED', amount: { amount: quotation.totalDisplay, currency: quotation.displayCurrency }, reference: quotation.quotationNumber };
  // The estimated shipping charge: carrier charge plus our shipping handling fee, as the calculator shows it.
  if (shipment.estimate) return { kind: 'ESTIMATED', amount: { amount: shipment.estimate.amountInr + (shipment.estimate.handlingFeeInr ?? 0), currency: 'INR' } };
  return undefined;
}

/** What a customer may see of a shipment's events: staff-written notes only when switched on for customers. */
export function customerEvents(events: TrackingEvent[]): TrackingEvent[] {
  return events.flatMap((e) => {
    if (e.source !== 'ADMIN' || e.customerVisible) return [e];
    if (e.noteOnly) return []; // a staff note that was not marked for the customer
    const { description: _d, location: _l, ...rest } = e;
    return [{ ...rest, description: '' } as TrackingEvent]; // the status step stays, the staff text does not
  });
}

/**
 * The system estimate for a shipment still being priced: once it is packed, it follows the packed weight and size (what the
 * carrier bills) instead of the item weights it was made with when requested. Unchanged after the customer has approved.
 */
const PRICEABLE: ShipmentStatus[] = ['CONSOLIDATION_REQUESTED', 'PREPARING', 'QUOTATION_PENDING'];
function currentEstimate(shipment: Shipment, config: PlatformConfig): Shipment['estimate'] {
  if (!PRICEABLE.includes(shipment.status) || !shipment.packedWeightGrams) return shipment.estimate;
  const [cheapest] = estimateInternationalShipping({ weightGrams: shipment.packedWeightGrams, dimensions: shipment.packedDimensions, country: shipment.destinationAddress.country }, config.carriers, handlingRuleOf(config));
  return cheapest ? { amountInr: cheapest.amountInr, carrierCode: cheapest.carrierCode, ...(cheapest.handlingFeeInr !== undefined ? { handlingFeeInr: cheapest.handlingFeeInr } : {}) } : undefined;
}

export async function getShipmentDetail(deps: Deps, stored: Shipment, audience: 'customer' | 'staff' = 'staff') {
  const config = await deps.repos.config.get();
  const shipment: Shipment = { ...stored, estimate: currentEstimate(stored, config) };
  const events = await deps.repos.shipments.events.list(shipment.id, false);
  const items = await Promise.all(shipment.itemIds.map((id) => deps.repos.items.get(id)));
  const adapter = shipment.carrierCode ? deps.carriers.resolve(shipment.carrierCode, config.carriers) : undefined;
  const carrier = config.carriers.find((c) => c.code === shipment.carrierCode);
  const price = await shipmentPrice(deps, shipment);
  return {
    ...(audience === 'customer' ? forCustomer(shipment) : shipment),
    price,
    nextAction: SHIPMENT_NEXT_ACTION[shipment.status],
    carrierName: carrier?.name,
    serviceLevelName: carrier?.serviceLevels.find((l) => l.code === shipment.serviceLevel)?.name,
    trackingUrl: shipment.trackingNumber ? adapter?.trackingUrl(shipment.trackingNumber) ?? publicTrackingUrl(shipment.carrierCode, shipment.trackingNumber) : undefined,
    items: items.filter(Boolean).map((i) => ({ id: i!.id, productName: i!.productName, weightGrams: i!.weightGrams, status: i!.status, ...(audience === 'staff' ? { pickupRef: i!.pickupRef, pickupCarrierInr: i!.pickupCarrierInr } : {}) })),
    events: (audience === 'customer' ? customerEvents(events) : events).slice().reverse(),
    timeline: buildTimeline(events, shipment.status),
  };
}

export async function getCustomerShipment(deps: Deps, userId: string, id: string) {
  return getShipmentDetail(deps, await deps.repos.shipments.getOwned(id, userId, 'Shipment'), 'customer');
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

const ITEM_STATUS_FOR_SHIPMENT: Partial<Record<ShipmentStatus, LockerItemStatus>> = {
  PACKED: 'PACKED',
  LABEL_CREATED: 'READY_TO_SHIP',
  PICKED_UP: 'SHIPPED',
  CANCELLED: 'STORED',
};

export const adminUpdateShipmentInput = z.object({
  expectedVersion: z.number().int(),
  status: z.enum(SHIPMENT_STATUSES).optional(),
  carrierCode: text(40).optional(),
  serviceLevel: text(40).optional(),
  trackingNumber: text(80).optional(),
  packedWeightGrams: z.number().int().positive().max(200_000).optional(),
  packedDimensions: dimensions.optional(),
  estimatedDeliveryDays: z.object({ min: z.number().int().min(0), max: z.number().int().min(0) }).optional(),
  eventDescription: text(300).optional(),
  eventLocation: text(120).optional(),
  /** Show the description and location to the customer (off by default; the status step itself always shows). */
  eventVisibleToCustomer: z.boolean().optional(),
});

/**
 * Why staff cannot set this status by hand, if they cannot. The quotation and payment statuses follow the quotation and
 * its order, which set them automatically: set by hand without them, the shipment would look paid with no order,
 * payment or invoice behind it.
 */
export async function shipmentStatusBlocker(deps: Deps, s: Shipment, to: ShipmentStatus): Promise<string | undefined> {
  if (!['QUOTATION_PENDING', 'PAYMENT_PENDING', 'PAID'].includes(to)) return undefined;
  const q = s.activeQuotationId ? await deps.repos.quotations.get(s.activeQuotationId) : undefined;
  if (to === 'QUOTATION_PENDING') {
    if (q?.status === 'SENT') return undefined;
    return q?.status === 'APPROVED' ? `Quotation ${q.quotationNumber} is already approved.` : 'Send the customer a quotation first. The shipment then moves by itself.';
  }
  if (!q) return 'This shipment has no quotation. Send one to the customer first.';
  if (q.status !== 'APPROVED') return `Quotation ${q.quotationNumber} is not approved yet. If the customer agreed or paid directly, open the quotation and use "Approve for the customer".`;
  if (to === 'PAYMENT_PENDING') return undefined;
  const order = s.orderId ? await deps.repos.orders.get(s.orderId) : undefined;
  return order && order.status !== 'PENDING_PAYMENT' && order.status !== 'CANCELLED' ? undefined : `The payment for quotation ${q.quotationNumber} is not recorded yet. Record it in Payments and the shipment moves to Paid by itself.`;
}

/** The next statuses staff cannot choose now, each with the reason. */
export async function shipmentStatusBlockers(deps: Deps, s: Shipment): Promise<Partial<Record<ShipmentStatus, string>>> {
  const all = await Promise.all(SHIPMENT_TRANSITIONS[s.status].map(async (to) => [to, await shipmentStatusBlocker(deps, s, to)] as const));
  return Object.fromEntries(all.filter(([, reason]) => reason));
}

export async function adminUpdateShipment(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const data = parse(adminUpdateShipmentInput, input);
  const s = await deps.repos.shipments.getOrThrow(id, 'Shipment');
  if (s.version !== data.expectedVersion) throw badRequest('Shipment was modified by someone else. Reload and retry.');
  const config = await deps.repos.config.get();
  if (data.carrierCode && !deps.carriers.resolve(data.carrierCode, config.carriers)) throw badRequest('Unknown or disabled carrier');
  const { expectedVersion: _v, eventDescription, eventLocation, eventVisibleToCustomer, status, ...changes } = data;
  const next: Shipment = { ...s, ...changes };

  // The weight changed after packing: until the customer has approved a quotation, keep the stored estimate in step.
  if (changes.packedWeightGrams !== undefined || changes.packedDimensions !== undefined) next.estimate = currentEstimate(next, config);

  if (status && status !== s.status) {
    assertTransition('Shipment', SHIPMENT_TRANSITIONS, s.status, status);
    const blocked = await shipmentStatusBlocker(deps, s, status);
    if (blocked) throw badRequest(blocked);
    if (status === 'PACKED' && !(next.packedWeightGrams && next.packedDimensions)) {
      throw badRequest('Enter packed weight and dimensions before marking as packed');
    }
    if (status === 'LABEL_CREATED' && !(next.carrierCode && next.trackingNumber)) {
      throw badRequest('Select a carrier and enter the tracking number first');
    }
    next.status = status;
  }
  const saved = await deps.repos.shipments.save(next);

  if (status && status !== s.status) {
    const itemStatus = ITEM_STATUS_FOR_SHIPMENT[status];
    if (itemStatus) {
      for (const itemId of s.itemIds) {
        const item = await deps.repos.items.get(itemId);
        if (!item) continue;
        await deps.repos.items.save({ ...item, status: itemStatus, shipmentId: status === 'CANCELLED' ? undefined : item.shipmentId });
      }
    }
    await addTrackingEvent(deps, saved, status, eventDescription || `Status updated to ${status.replace(/_/g, ' ').toLowerCase()}`, 'ADMIN', eventLocation, undefined, { customerVisible: eventVisibleToCustomer });
    const link = `/account/shipments/view/?id=${id}`;
    const carrierName = config.carriers.find((c) => c.code === saved.carrierCode)?.name ?? saved.carrierCode;
    if (status === 'PACKED') await notify(deps, s.userId, 'CONSOLIDATION_COMPLETED', { shipmentNumber: s.shipmentNumber }, link);
    if (status === 'PICKED_UP') await notify(deps, s.userId, 'SHIPMENT_DISPATCHED', { shipmentNumber: s.shipmentNumber, carrier: carrierName, trackingNumber: saved.trackingNumber }, link);
    if (status === 'CUSTOMS') await notify(deps, s.userId, 'CUSTOMS_UPDATE', { shipmentNumber: s.shipmentNumber, message: (eventVisibleToCustomer && eventDescription) || 'Your shipment is being processed by customs.' }, link);
    if (status === 'DELIVERED') {
      await notify(deps, s.userId, 'SHIPMENT_DELIVERED', { shipmentNumber: s.shipmentNumber }, link);
      await subjectCompleted(deps, saved.orderId);
    }
  }
  await audit(deps, actor, 'shipment.updated', { type: 'SHIPMENT', id, userId: s.userId }, s, saved);
  return saved;
}

/**
 * What the printed shipping label shows: our hub as the sender, the customer's address, the packed weight and the
 * day it is printed. Only for a parcel that is packed and ready to ship (SHIPMENT_LABEL_STATUSES).
 */
export async function shipmentLabel(deps: Deps, shipment: Shipment) {
  if (!canPrintShipmentLabel(shipment.status)) throw badRequest('The label can be printed once the shipment is packed');
  const config = await deps.repos.config.get();
  const w = config.warehouse;
  const carrier = config.carriers.find((c) => c.code === shipment.carrierCode);
  const d = shipment.destinationAddress;
  return {
    shipmentNumber: shipment.shipmentNumber,
    lockerId: shipment.lockerId,
    status: shipment.status,
    from: {
      name: config.business.legalName.trim() || w.name,
      line1: w.line1,
      line2: w.line2,
      city: w.city,
      region: w.state,
      postalCode: w.pin,
      country: w.country,
      phone: w.phone,
    },
    /** The hub address is still the placeholder: the label must not be used until it is set in Admin → Configuration. */
    fromConfigured: w.line1 !== 'ADDRESS TO BE CONFIGURED',
    to: { name: d.name, line1: d.line1, line2: d.line2, city: d.city, region: d.region, postalCode: d.postalCode, country: d.country, phone: d.phone },
    weightGrams: shipment.packedWeightGrams ?? shipment.totalWeightGrams,
    dimensions: shipment.packedDimensions,
    carrierName: carrier?.name ?? shipment.carrierCode,
    serviceLevelName: carrier?.serviceLevels.find((l) => l.code === shipment.serviceLevel)?.name ?? shipment.serviceLevel,
    trackingNumber: shipment.trackingNumber,
    printedAt: deps.clock.now().toISOString(),
  };
}

export const trackingEventInput = z.object({
  description: text(300).pipe(z.string().min(2)),
  location: text(120).optional(),
  occurredAt: z.string().datetime().optional(),
  /** Show this note to the customer (off by default). */
  customerVisible: z.boolean().optional(),
});

/** Adds an informational event without changing status (e.g. "Arrived at hub"). */
export async function adminAddTrackingEvent(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const data = parse(trackingEventInput, input);
  const s = await deps.repos.shipments.getOrThrow(id, 'Shipment');
  const ev = await addTrackingEvent(deps, s, s.status, data.description, 'ADMIN', data.location, data.occurredAt, { customerVisible: data.customerVisible, noteOnly: true });
  await audit(deps, actor, 'shipment.tracking_event.added', { type: 'SHIPMENT', id, userId: s.userId }, undefined, { description: data.description });
  return { ...ev, milestone: undefined };
}
