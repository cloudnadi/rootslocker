import { z } from 'zod';
import {
  ITEM_CONDITIONS,
  LOCKER_ITEM_STATUSES,
  LOCKER_ITEM_TRANSITIONS,
  PHOTO_KINDS,
  RESTRICTION_FLAGS,
  SHIPPING_ELIGIBILITY,
  assertTransition,
  checkRestrictions,
  itemDisplay,
  lockerStorageFeeInr,
  type LockerItem,
  type PlatformConfig,
  type Shipment,
  customerShipCheck,
} from '@rootslocker/shared';
import { addDays } from '../lib/clock';
import { AppError, badRequest, notFound } from '../lib/errors';
import { newId } from '../lib/ids';
import { dimensions, isoDate, money, parse, requiredText, text } from '../lib/validation';
import { findCourier, INVOICE_TYPES, MAX_INVOICE_BYTES, MAX_PACKAGES_PER_SUBMISSION } from '@rootslocker/shared';
import type { FileStorage } from '../integrations/storage';
import { ALLOWED_UPLOAD_TYPES } from '../integrations/storage';
import { audit } from './audit';
import type { AdminActor, Actor, Deps } from './context';
import { notify } from './notifications';
import { checkItem, customerDestination, notShippableItems, providedCheckInput, reviewedCheck, shipCheckConfirmError, withinBudget } from './ship-check';
import { subjectCompleted } from './rewards-hooks';

/**
 * The customer's India address: their name with the locker ID, then the company name and the hub address.
 * The company name on line 1 tells couriers the parcel is for a business address (our hub), and the locker ID next
 * to the name is how we match the parcel to the customer.
 */
export function lockerAddress(config: PlatformConfig, recipient: string, lockerId: string) {
  const w = config.warehouse;
  const company = config.business.legalName.trim();
  return {
    recipient: `${recipient} (${lockerId})`,
    lockerId,
    line1: company ? `${company}, ${w.line1}` : w.line1,
    line2: w.line2,
    city: w.city,
    state: w.state,
    pin: w.pin,
    country: w.country,
    phone: w.phone,
  };
}

export async function getCustomerLocker(deps: Deps, userId: string) {
  const profile = await deps.repos.users.getOrThrow(userId, 'Profile');
  if (!profile.lockerId) throw notFound('Locker');
  const locker = await deps.repos.lockers.getOwned(profile.lockerId, userId, 'Locker');
  const config = await deps.repos.config.get();
  const [items, shipments] = await Promise.all([deps.repos.items.listAllByOwner(userId), deps.repos.shipments.listAllByOwner(userId)]);
  const byShipment = new Map(shipments.map((s) => [s.id, s]));
  // The same grouping as the locker page's lists (itemDisplay), so the dashboard can never disagree with it.
  const grouped = items.filter((i) => i.status !== 'ARCHIVED').map((i) => ({ item: i, display: itemDisplay(i, i.shipmentId ? byShipment.get(i.shipmentId) : undefined) }));
  const ready = grouped.filter((g) => g.display.group === 'ready').map((g) => g.item);
  const now = deps.clock.now();
  const oldest = ready.filter((i) => i.receivedAt).map((i) => i.receivedAt!).sort()[0];
  return {
    locker,
    address: lockerAddress(config, profile.fullName, locker.lockerId),
    summary: {
      /** Items ready to ship (in the locker, not in a shipment): exactly the locker's "Ready to ship" list. */
      itemCount: ready.length,
      readyCount: ready.length,
      /** Checking in, or part of a shipment that has not left yet (expected packages are counted apart). */
      inProgressCount: grouped.filter((g) => g.display.group === 'progress' && g.item.status !== 'EXPECTED').length,
      historyCount: grouped.filter((g) => g.display.group === 'history').length,
      expectedCount: items.filter((i) => i.status === 'EXPECTED').length,
      totalWeightGrams: ready.reduce((s, i) => s + (i.weightGrams ?? 0), 0),
      oldestReceivedAt: oldest,
      storageDays: oldest ? Math.floor((now.getTime() - new Date(oldest).getTime()) / 86_400_000) : 0,
      freeStorageDays: config.freeStorageDays,
      // Storage is charged per locker per day (not per item), from when the longest-stored item's free period ends.
      accruedStorageFeeInr: lockerStorageFeeInr(
        ready.filter((i) => i.receivedAt).map((i) => i.receivedAt!),
        now,
        config.freeStorageDays,
        config.storageFeePerDayInr,
      ),
    },
  };
}

/** Customer view of an item: strips internal notes and adds next action + restriction check. */
export function toCustomerItem(item: LockerItem, config: PlatformConfig, country?: string, shipment?: Pick<Shipment, 'id' | 'shipmentNumber' | 'status'> & { itemIds?: string[] }) {
  const { notes: _internal, storageLocation: _loc, registeredBy: _staff, pickupCarrierInr: _cost, photos, shipCheck, ...rest } = item;
  // What the customer sees follows the item's shipment when it has one (see itemDisplay).
  const display = itemDisplay(item, shipment);
  return {
    ...rest,
    ...(shipCheck ? { shipCheck: customerShipCheck(shipCheck) } : {}),
    photos: photos.map((p) => ({ id: p.id, kind: p.kind, uploadedAt: p.uploadedAt })),
    display,
    nextAction: display.nextAction,
    restrictions: checkRestrictions({
      flags: item.restrictionFlags,
      eligibility: item.shippingEligibility,
      destinationCountry: country,
      countryRestrictions: config.countryRestrictions,
    }),
  };
}

export async function listCustomerItems(deps: Deps, userId: string, status?: string) {
  const profile = await deps.repos.users.getOrThrow(userId, 'Profile');
  const config = await deps.repos.config.get();
  const [items, shipments] = await Promise.all([deps.repos.items.listAllByOwner(userId), deps.repos.shipments.listAllByOwner(userId)]);
  const byShipment = new Map(shipments.map((s) => [s.id, s]));
  return items
    .filter((i) => (status ? i.status === status : i.status !== 'ARCHIVED'))
    .map((i) => toCustomerItem(i, config, profile.country, i.shipmentId ? byShipment.get(i.shipmentId) : undefined));
}

export async function getCustomerItem(deps: Deps, userId: string, id: string) {
  const item = await deps.repos.items.getOwned(id, userId, 'Item');
  const profile = await deps.repos.users.getOrThrow(userId, 'Profile');
  const shipment = item.shipmentId ? await deps.repos.shipments.get(item.shipmentId) : undefined;
  return toCustomerItem(item, await deps.repos.config.get(), profile.country, shipment);
}

/** Short-lived pre-signed URLs; ownership is verified before signing. */
export async function getItemPhotoUrls(deps: Deps, item: LockerItem) {
  return Promise.all(
    item.photos.map(async (p) => ({ id: p.id, kind: p.kind, uploadedAt: p.uploadedAt, url: await deps.storage.presignDownload(p.s3Key) })),
  );
}

// ---------------------------------------------------------------------------
// Customer-registered expected packages
// ---------------------------------------------------------------------------

export const expectedPackageInput = z.object({
  seller: requiredText(120),
  orderNumber: text(100).optional(),
  trackingNumber: text(100).optional(),
  /** A courier from the master list (code or name); stored as its code. */
  courier: text(60).optional(),
  /** Key returned by POST /me/uploads/invoice. */
  invoiceKey: z.string().max(300).optional(),
  expectedDeliveryDate: isoDate.optional(),
  productDescription: requiredText(300),
  estimatedValue: money.optional(),
  packageCount: z.number().int().min(1).max(20).default(1),
  /** Category the customer picked in "Can I ship this?" (the result is recomputed here). */
  shipCheck: providedCheckInput.optional(),
  acknowledgeShipCheck: z.boolean().optional(),
});

export const expectedPackagesInput = z.object({
  packages: z.array(expectedPackageInput).min(1, 'Add at least one package').max(MAX_PACKAGES_PER_SUBMISSION, `At most ${MAX_PACKAGES_PER_SUBMISSION} packages at a time`),
  acknowledgeShipCheck: z.boolean().optional(),
});

/** A customer may only attach invoices they uploaded themselves. */
const invoicePrefix = (userId: string) => `customers/${userId}/invoices/`;

/** Pre-signed upload for a purchase invoice: PDF, JPG or PNG, up to 10 MB. */
export async function presignInvoice(deps: Deps, userId: string, input: unknown) {
  const data = parse(
    z.object({
      contentType: z.string().refine((t) => !!INVOICE_TYPES[t], 'Invoices can be PDF, JPG or PNG files'),
      contentLength: z.number().int().positive().max(MAX_INVOICE_BYTES, 'The invoice must be 10 MB or smaller'),
    }),
    input,
  );
  return (deps.storage as FileStorage).presignUpload(`${invoicePrefix(userId)}${newId()}.${INVOICE_TYPES[data.contentType]}`, data.contentType, data.contentLength);
}

/** A short-lived download link for the invoice on one of the customer's own items. */
export async function getItemInvoiceUrl(deps: Deps, userId: string, id: string) {
  const item = await deps.repos.items.getOwned(id, userId, 'Item');
  if (!item.invoiceKey) throw notFound('Invoice');
  return { url: await deps.storage.presignDownload(item.invoiceKey) };
}

/**
 * Registers one or several expected packages in one submission: everything is checked first (the ship
 * check, the invoice keys), and nothing is created unless every package is valid.
 */
export async function registerExpectedPackages(deps: Deps, userId: string, input: unknown, actor: Actor, staff?: { pickupRef: string; pickupCarrierInr?: number; notifyCustomer: boolean }) {
  const data = parse(expectedPackagesInput, input);
  const profile = await deps.repos.users.getOrThrow(userId, 'Profile');
  if (!profile.lockerId) throw badRequest('Locker not yet assigned');
  data.packages.forEach((p, i) => {
    if (p.invoiceKey && !p.invoiceKey.startsWith(invoicePrefix(userId))) throw badRequest(`Invalid invoice for package ${i + 1}`);
  });
  const couriers = (await deps.repos.config.get()).couriers.filter((c) => c.enabled);
  const courierCodes = data.packages.map((p, i) => {
    if (!p.courier) return undefined;
    const found = findCourier(couriers, p.courier);
    if (!found) throw badRequest(`Choose a courier from the list for package ${i + 1}`);
    return found.code;
  });
  const dest = await customerDestination(deps, userId);
  const destination = dest.destination ?? dest.suggested;
  const checks = destination
    ? await withinBudget(data.packages, (d) => checkItem(deps, { productText: d.productDescription, destination, channel: 'EXPECTED_PACKAGE', provided: d.shipCheck }))
    : [];
  const flagged = notShippableItems(data.packages.map((d, i) => ({ productName: d.productDescription, shipCheck: checks[i] })));
  if (flagged.length && !data.acknowledgeShipCheck) throw shipCheckConfirmError(flagged.map((f) => ({ ...f })));
  const now = deps.clock.now().toISOString();
  const created: LockerItem[] = [];
  for (const [i, p] of data.packages.entries()) {
    const shipCheck = checks[i];
    const item: LockerItem = {
      id: newId(),
      lockerId: profile.lockerId,
      userId,
      source: staff ? 'STAFF_REGISTERED' : 'CUSTOMER_REGISTERED',
      ...(staff ? { pickupRef: staff.pickupRef, registeredBy: actor.id, ...(staff.pickupCarrierInr ? { pickupCarrierInr: staff.pickupCarrierInr } : {}) } : {}),
      status: 'EXPECTED',
      productName: p.productDescription,
      seller: p.seller,
      orderReference: p.orderNumber,
      trackingNumber: p.trackingNumber,
      ...(courierCodes[i] ? { courier: courierCodes[i] } : {}),
      ...(p.invoiceKey ? { invoiceKey: p.invoiceKey } : {}),
      expectedDeliveryDate: p.expectedDeliveryDate,
      expectedPackageCount: p.packageCount,
      declaredValue: p.estimatedValue,
      photos: [],
      restrictionFlags: [],
      shippingEligibility: 'UNVERIFIED',
      ...(shipCheck ? { shipCheck } : {}),
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    await deps.repos.items.create(item);
    await audit(deps, actor, staff ? 'package.expected.registered_on_behalf' : 'package.expected.registered', { type: 'LOCKER_ITEM', id: item.id, userId }, undefined, item);
    if (!staff) await notify(deps, userId, 'PACKAGE_EXPECTED', { item: item.productName }, `/account/locker/item/?id=${item.id}`);
    created.push(item);
  }
  // A pickup we arranged: one message for the whole submission, naming the pickup reference.
  if (staff?.notifyCustomer) {
    const items = created.length === 1 ? `"${created[0]!.productName}"` : `${created.length} packages`;
    const link = created.length === 1 ? `/account/locker/item/?id=${created[0]!.id}` : '/account/locker/';
    await notify(deps, userId, 'PICKUP_ARRANGED', { pickupRef: staff.pickupRef, items }, link);
  }
  return { items: created };
}

export const adminExpectedPackagesInput = z.object({
  customerId: z.string().min(1),
  /** Free text: the pickup we arranged (courier booking number, AWB, ticket...). Shared by every package of this submission. */
  pickupRef: requiredText(100),
  /** The courier's charge for this pickup (INR paise), if known: pre-fills the pickup on the shipping quotation. */
  pickupCarrierInr: z.number().int().min(0).max(10_000_000).optional(),
  notifyCustomer: z.boolean().default(true),
  packages: z.array(expectedPackageInput.omit({ invoiceKey: true })).min(1, 'Add at least one package').max(MAX_PACKAGES_PER_SUBMISSION, `At most ${MAX_PACKAGES_PER_SUBMISSION} packages at a time`),
  acknowledgeShipCheck: z.boolean().optional(),
});

/**
 * Staff registering expected packages for a customer, e.g. parcels we are picking up for them. Same checks as the
 * customer's own form (ship check, courier list); the items are marked STAFF_REGISTERED and carry the pickup reference.
 */
export async function adminRegisterExpectedPackages(deps: Deps, input: unknown, actor: AdminActor) {
  const { customerId, pickupRef, pickupCarrierInr, notifyCustomer, ...rest } = parse(adminExpectedPackagesInput, input);
  const customer = await deps.repos.users.get(customerId);
  if (!customer) throw badRequest('Choose an existing customer.');
  if (customer.status === 'SUSPENDED') throw badRequest('This customer is suspended.');
  if (customer.status === 'DEACTIVATED') throw badRequest('This customer\'s account is deactivated. Reactivate it first.');
  return registerExpectedPackages(deps, customerId, rest, actor, { pickupRef, pickupCarrierInr, notifyCustomer });
}

/** One expected package (the single-package form and older clients). */
export async function registerExpectedPackage(deps: Deps, userId: string, input: unknown, actor: Actor) {
  const { acknowledgeShipCheck, ...pkg } = (input ?? {}) as Record<string, unknown>;
  const { items } = await registerExpectedPackages(deps, userId, { packages: [pkg], acknowledgeShipCheck }, actor);
  return items[0]!;
}

export async function cancelExpectedPackage(deps: Deps, userId: string, id: string, actor: Actor) {
  const item = await deps.repos.items.getOwned(id, userId, 'Item');
  if (item.status !== 'EXPECTED') throw badRequest('Only expected packages can be cancelled');
  if (item.source === 'STAFF_REGISTERED') throw badRequest('This is a pickup our team arranged. Please contact us to change or cancel it.');
  const saved = await deps.repos.items.save({ ...item, status: 'ARCHIVED' });
  await audit(deps, actor, 'package.expected.cancelled', { type: 'LOCKER_ITEM', id, userId }, item, saved);
  return saved;
}

// ---------------------------------------------------------------------------
// Admin operations
// ---------------------------------------------------------------------------

export const receivePackageInput = z.object({
  lockerId: z.string().regex(/^ROOTS-\d{6,}$/, 'Invalid locker ID'),
  /** Match to an existing EXPECTED item (customer-registered or personal shopper). */
  expectedItemId: z.string().optional(),
  shoppingRequestId: z.string().optional(),
  productName: requiredText(300),
  seller: text(120).optional(),
  orderReference: text(100).optional(),
  trackingNumber: text(100).optional(),
  weightGrams: z.number().int().positive().max(100_000),
  dimensions: dimensions.optional(),
  condition: z.enum(ITEM_CONDITIONS).default('NOT_INSPECTED'),
  storageLocation: text(60).optional(),
  notes: text(2000).optional(),
  /** Photos uploaded for this parcel (see presignReceivePhoto). Every received parcel needs at least one. */
  photos: z.array(z.object({ photoId: z.string().min(10), kind: z.enum(PHOTO_KINDS), key: z.string().min(1) })).max(12).default([]),
  /** Only when no photo can be taken: why. Recorded on the item and in the audit log. */
  noPhotosReason: text(300).optional(),
}).refine((d) => d.photos.length > 0 || (d.noPhotosReason ?? '').trim().length >= 5, {
  path: ['photos'],
  message: 'Add at least one photo of the parcel, or give a reason (at least 5 characters) why none can be taken.',
});

/** Upload URL for a photo taken while receiving a parcel (the item does not exist yet). */
export async function presignReceivePhoto(deps: Deps, lockerId: string, input: unknown) {
  const data = parse(photoUploadInput, input);
  await deps.repos.lockers.getOrThrow(lockerId, 'Locker');
  const photoId = newId();
  const key = `lockers/${lockerId}/incoming/${data.kind.toLowerCase()}-${photoId}.${ALLOWED_UPLOAD_TYPES[data.contentType]}`;
  const upload = await deps.storage.presignUpload(key, data.contentType, data.contentLength);
  return { photoId, ...upload };
}

export async function receivePackage(deps: Deps, input: unknown, actor: AdminActor) {
  const data = parse(receivePackageInput, input);
  const locker = await deps.repos.lockers.getOrThrow(data.lockerId, 'Locker');
  if (locker.status === 'CLOSED') throw badRequest('This locker is closed because the customer\'s account is deactivated. Do not accept the parcel, or ask a manager to reactivate the account.');
  if (locker.status !== 'ACTIVE') throw badRequest('Locker is not active');
  const config = await deps.repos.config.get();
  const now = deps.clock.now();
  const iso = now.toISOString();
  const deadline = addDays(now, config.freeStorageDays).toISOString();
  const status = data.condition === 'NOT_INSPECTED' ? 'INSPECTION_PENDING' : 'STORED';
  if (data.photos.some((p) => !p.key.startsWith(`lockers/${locker.lockerId}/incoming/`))) throw badRequest('A photo does not belong to this locker');
  const photos = data.photos.map((p) => ({ id: p.photoId, kind: p.kind, s3Key: p.key, uploadedAt: iso, uploadedBy: actor.id }));
  const photoOverride = photos.length ? undefined : { reason: data.noPhotosReason!.trim(), by: actor.id, at: iso };

  // Staff who type a shopper request id without picking the expected package still get the match:
  // the request's expected package whose name fits, or its only one left.
  let expectedItemId = data.expectedItemId;
  if (!expectedItemId && data.shoppingRequestId) {
    const waiting = (await deps.repos.items.listAllByOwner(locker.userId)).filter((i) => i.shoppingRequestId === data.shoppingRequestId && i.status === 'EXPECTED');
    const name = data.productName.trim().toLowerCase();
    const named = waiting.filter((i) => i.productName.toLowerCase().includes(name) || name.includes(i.productName.toLowerCase()));
    expectedItemId = (named.length === 1 ? named[0] : waiting.length === 1 ? waiting[0] : undefined)?.id;
  }

  let item: LockerItem;
  let prev: LockerItem | undefined;
  if (expectedItemId) {
    prev = await deps.repos.items.getOrThrow(expectedItemId, 'Expected item');
    if (prev.lockerId !== locker.lockerId) throw badRequest('Expected item belongs to a different locker');
    assertTransition('LockerItem', LOCKER_ITEM_TRANSITIONS, prev.status, 'RECEIVED');
    item = await deps.repos.items.save({
      ...prev,
      status,
      productName: data.productName,
      seller: data.seller ?? prev.seller,
      orderReference: data.orderReference ?? prev.orderReference,
      trackingNumber: data.trackingNumber ?? prev.trackingNumber,
      weightGrams: data.weightGrams,
      dimensions: data.dimensions,
      condition: data.condition,
      storageLocation: data.storageLocation,
      notes: data.notes,
      receivedAt: iso,
      storageDeadline: deadline,
      photos: [...prev.photos, ...photos],
      ...(photoOverride ? { photoOverride } : {}),
    });
  } else {
    item = {
      id: newId(),
      lockerId: locker.lockerId,
      userId: locker.userId,
      source: data.shoppingRequestId ? 'PERSONAL_SHOPPER' : 'WAREHOUSE_RECEIVED',
      status,
      productName: data.productName,
      seller: data.seller,
      orderReference: data.orderReference,
      trackingNumber: data.trackingNumber,
      weightGrams: data.weightGrams,
      dimensions: data.dimensions,
      condition: data.condition,
      storageLocation: data.storageLocation,
      notes: data.notes,
      receivedAt: iso,
      storageDeadline: deadline,
      photos,
      ...(photoOverride ? { photoOverride } : {}),
      restrictionFlags: [],
      shippingEligibility: 'UNVERIFIED',
      shoppingRequestId: data.shoppingRequestId,
      createdAt: iso,
      updatedAt: iso,
      version: 1,
    };
    await deps.repos.items.create(item);
  }

  // A matched personal-shopper package carries its request id; otherwise staff may type one.
  const requestId = data.shoppingRequestId ?? item.shoppingRequestId;
  if (requestId) {
    const sr = await deps.repos.shoppingRequests.getOrThrow(requestId, 'Shopping request');
    if (sr.userId !== locker.userId) throw badRequest('Shopping request belongs to a different customer');
    if (sr.status === 'PURCHASED') {
      // The request is RECEIVED once every one of its expected packages has arrived.
      const stillExpected = (await deps.repos.items.listAllByOwner(sr.userId)).some((i) => i.shoppingRequestId === sr.id && i.status === 'EXPECTED');
      if (!stillExpected) {
        await deps.repos.shoppingRequests.save({ ...sr, status: 'RECEIVED' });
        await subjectCompleted(deps, sr.orderId);
      }
    }
  }

  await audit(deps, actor, 'package.received', { type: 'LOCKER_ITEM', id: item.id, userId: item.userId }, prev, item);
  if (photoOverride) await audit(deps, actor, 'package.received_without_photos', { type: 'LOCKER_ITEM', id: item.id, userId: item.userId }, undefined, { reason: photoOverride.reason });
  await notify(
    deps,
    item.userId,
    'PACKAGE_RECEIVED',
    { item: item.productName, weight: `${(data.weightGrams / 1000).toFixed(2)} kg` },
    `/account/locker/item/?id=${item.id}`,
  );
  return item;
}

export const updateItemInput = z.object({
  expectedVersion: z.number().int(),
  status: z.enum(LOCKER_ITEM_STATUSES).optional(),
  productName: requiredText(300).optional(),
  weightGrams: z.number().int().positive().max(100_000).optional(),
  dimensions: dimensions.optional(),
  condition: z.enum(ITEM_CONDITIONS).optional(),
  storageLocation: text(60).optional(),
  restrictionFlags: z.array(z.enum(RESTRICTION_FLAGS)).optional(),
  shippingEligibility: z.enum(SHIPPING_ELIGIBILITY).optional(),
  customerActionRequired: text(1000).optional(),
  /** Move the item to another locker (e.g. mis-labelled package). */
  moveToLockerId: z.string().regex(/^ROOTS-\d{6,}$/).optional(),
  notes: text(2000).optional(),
  /** The pickup reference of a staff-registered package. */
  pickupRef: text(100).optional(),
  /** The courier's charge for the pickup (INR paise). */
  pickupCarrierInr: z.number().int().min(0).max(10_000_000).optional(),
});

export async function adminUpdateItem(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const data = parse(updateItemInput, input);
  const item = await deps.repos.items.getOrThrow(id, 'Item');
  if (item.version !== data.expectedVersion) throw badRequest('Item was modified by someone else. Reload and retry.');
  const { expectedVersion: _v, moveToLockerId, ...changes } = data;
  const next: LockerItem = { ...item, ...changes };
  if (data.status && data.status !== item.status) {
    assertTransition('LockerItem', LOCKER_ITEM_TRANSITIONS, item.status, data.status);
  }
  if (moveToLockerId && moveToLockerId !== item.lockerId) {
    const target = await deps.repos.lockers.getOrThrow(moveToLockerId, 'Target locker');
    next.lockerId = target.lockerId;
    next.userId = target.userId;
  }
  if (data.customerActionRequired === '') delete next.customerActionRequired;
  const saved = await deps.repos.items.save(next);
  await audit(deps, actor, 'locker_item.updated', { type: 'LOCKER_ITEM', id, userId: saved.userId }, item, saved);

  if (data.status === 'STORED' && item.status !== 'STORED') {
    await notify(deps, saved.userId, 'PACKAGE_STORED', {
      item: saved.productName,
      deadline: saved.storageDeadline?.slice(0, 10),
    }, `/account/locker/item/?id=${id}`);
  }
  if (data.customerActionRequired && data.customerActionRequired !== item.customerActionRequired) {
    await notify(deps, saved.userId, 'CUSTOMER_ACTION_REQUIRED', { message: data.customerActionRequired }, `/account/locker/item/?id=${id}`);
  }
  return saved;
}

export const photoUploadInput = z.object({
  kind: z.enum(PHOTO_KINDS),
  contentType: z.string().refine((t) => !!ALLOWED_UPLOAD_TYPES[t], 'Unsupported file type'),
  contentLength: z.number().int().positive(),
});

export async function presignItemPhoto(deps: Deps, id: string, input: unknown) {
  const data = parse(photoUploadInput, input);
  const item = await deps.repos.items.getOrThrow(id, 'Item');
  const photoId = newId();
  const key = `lockers/${item.lockerId}/items/${item.id}/${data.kind.toLowerCase()}-${photoId}.${ALLOWED_UPLOAD_TYPES[data.contentType]}`;
  const upload = await deps.storage.presignUpload(key, data.contentType, data.contentLength);
  return { photoId, ...upload };
}

export async function confirmItemPhoto(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const data = parse(z.object({ photoId: z.string().min(10), kind: z.enum(PHOTO_KINDS), key: z.string().min(1) }), input);
  const item = await deps.repos.items.getOrThrow(id, 'Item');
  if (!data.key.startsWith(`lockers/${item.lockerId}/items/${item.id}/`)) throw badRequest('Key does not belong to this item');
  const photo = { id: data.photoId, kind: data.kind, s3Key: data.key, uploadedAt: deps.clock.now().toISOString(), uploadedBy: actor.id };
  const saved = await deps.repos.items.save({ ...item, photos: [...item.photos, photo] });
  await audit(deps, actor, 'locker_item.photo.added', { type: 'LOCKER_ITEM', id, userId: item.userId }, undefined, { photo: photo.kind });
  await notify(deps, item.userId, 'PACKAGE_PHOTOGRAPHED', { item: item.productName }, `/account/locker/item/?id=${id}`);
  return saved;
}

export async function adminCreateLocker(deps: Deps, input: unknown, actor: AdminActor) {
  const data = parse(z.object({ userId: z.string().min(1) }), input);
  const user = await deps.repos.users.getOrThrow(data.userId, 'Customer');
  if (user.lockerId) {
    const existing = await deps.repos.lockers.get(user.lockerId);
    if (existing && existing.status === 'ACTIVE') throw badRequest('Customer already has an active locker');
  }
  const config = await deps.repos.config.get();
  const lockerId = await deps.repos.lockers.nextLockerId();
  const now = deps.clock.now().toISOString();
  const locker = { id: lockerId, lockerId, userId: user.userId, status: 'ACTIVE' as const, warehouseId: config.warehouse.id, createdAt: now, updatedAt: now, version: 1 };
  await deps.repos.lockers.create(locker);
  await deps.repos.users.save({ ...user, lockerId });
  await audit(deps, actor, 'locker.assigned', { type: 'LOCKER', id: lockerId, userId: user.userId }, { lockerId: user.lockerId }, { lockerId });
  await notify(deps, user.userId, 'LOCKER_ACTIVATED', { lockerId }, '/account/locker/');
  return locker;
}

/** Team: re-run the "Can I ship this?" check for a locker item. */
export async function adminRecheckLockerItem(deps: Deps, id: string, actor: AdminActor) {
  const item = await deps.repos.items.getOrThrow(id, 'Item');
  const dest = await customerDestination(deps, item.userId);
  const destination = dest.destination ?? dest.suggested;
  if (!destination) throw badRequest('The customer has not chosen a destination for the checker yet');
  const shipCheck = await checkItem(deps, { productText: item.productName, destination, channel: 'EXPECTED_PACKAGE', source: 'STAFF' });
  if (!shipCheck) throw new AppError(503, 'CHECKER_UNAVAILABLE', 'The checker is unavailable right now. Try again later.');
  const saved = await deps.repos.items.save({ ...item, shipCheck });
  await audit(deps, actor, 'locker_item.checked', { type: 'LOCKER_ITEM', id, userId: item.userId }, item, saved);
  return saved;
}

/** Team: confirm or override the checker's result for a locker item. */
export async function adminReviewLockerItemCheck(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const item = await deps.repos.items.getOrThrow(id, 'Item');
  const saved = await deps.repos.items.save({ ...item, shipCheck: reviewedCheck(item.shipCheck, input, actor, deps.clock.now().toISOString()) });
  await audit(deps, actor, 'locker_item.check_reviewed', { type: 'LOCKER_ITEM', id, userId: item.userId }, item, saved);
  return saved;
}
