import { z } from 'zod';
import {
  SHOPPING_REQUEST_NEXT_ACTION,
  SHOPPING_REQUEST_STATUSES,
  SHOPPING_REQUEST_TRANSITIONS,
  assertTransition,
  type LockerItem,
  type ShoppingRequest,
  customerShipCheck,
} from '@rootslocker/shared';
import { AppError, badRequest } from '../lib/errors';
import { humanRef, newId } from '../lib/ids';
import { httpUrl, money, parse, requiredText, text } from '../lib/validation';
import { ALLOWED_UPLOAD_TYPES, MAX_UPLOAD_BYTES } from '../integrations/storage';
import { audit } from './audit';
import { assertReferenceImagesVerified, safeDownload } from './uploads';
import type { Actor, AdminActor, Deps } from './context';
import { getActiveProfile } from './profile';
import { checkItem, customerDestination, notShippableItems, providedCheckInput, reviewedCheck, shipCheckConfirmError, withinBudget } from './ship-check';

const itemInput = z.object({
  productName: requiredText(200),
  productUrl: httpUrl.optional(),
  preferredStore: text(120).optional(),
  quantity: z.number().int().min(1).max(100),
  size: text(40).optional(),
  color: text(40).optional(),
  brand: text(80).optional(),
  maxBudget: money.optional(),
  originRequirement: text(120).optional(),
  notes: text(1000).optional(),
  referenceImageKeys: z.array(z.string().max(300)).max(5).default([]),
  /** Category the customer picked in "Can I ship this?" (the result is recomputed here). */
  shipCheck: providedCheckInput.optional(),
});

export const shoppingRequestInput = z.object({
  items: z.array(itemInput).min(1).max(20),
  customerNotes: text(2000).optional(),
  /** Required when the checker says an item is not allowed. */
  acknowledgeShipCheck: z.boolean().optional(),
});

export function withNextAction(r: ShoppingRequest) {
  return { ...r, nextAction: SHOPPING_REQUEST_NEXT_ACTION[r.status] };
}

export async function presignReferenceImage(deps: Deps, userId: string, input: unknown) {
  const data = parse(
    z.object({
      contentType: z.string().refine((t) => !!ALLOWED_UPLOAD_TYPES[t], 'This file type is not supported. Use a JPEG, PNG, WebP or PDF file.'),
      contentLength: z.number().int().positive('The file is empty.').max(MAX_UPLOAD_BYTES, 'The file is larger than 10 MB.'),
    }),
    input,
  );
  const key = `customers/${userId}/references/${newId()}.${ALLOWED_UPLOAD_TYPES[data.contentType]}`;
  return deps.storage.presignUpload(key, data.contentType, data.contentLength);
}

export async function createShoppingRequest(deps: Deps, userId: string, input: unknown, actor: Actor) {
  const data = parse(shoppingRequestInput, input);
  const profile = await getActiveProfile(deps, userId);
  for (const item of data.items) {
    // Customers may only reference files they uploaded under their own prefix.
    if (item.referenceImageKeys.some((k) => !k.startsWith(`customers/${userId}/references/`))) {
      throw badRequest('Invalid reference image');
    }
    // ...and only files that really are images/PDFs: an executable renamed .jpg is rejected and deleted.
    await assertReferenceImagesVerified(deps, item.referenceImageKeys);
  }
  // "Can I ship this?" for every item: the customer's chosen category, else an automatic check
  // (within a time budget — items not checked in time are left for the team to check).
  const dest = await customerDestination(deps, userId);
  const destination = dest.destination ?? dest.suggested;
  const checks = destination
    ? await withinBudget(data.items, (i) => checkItem(deps, { productText: [i.brand, i.productName].filter(Boolean).join(' '), destination, quantity: i.quantity, channel: 'SHOPPING_REQUEST', provided: i.shipCheck }))
    : [];
  const items = data.items.map(({ shipCheck: _chosen, ...i }, idx) => ({ ...i, id: newId(), ...(checks[idx] ? { shipCheck: checks[idx] } : {}) }));
  const flagged = notShippableItems(items);
  if (flagged.length && !data.acknowledgeShipCheck) throw shipCheckConfirmError(flagged);

  const now = deps.clock.now().toISOString();
  const request: ShoppingRequest = {
    id: newId(),
    requestNumber: humanRef('SR'),
    userId,
    lockerId: profile.lockerId,
    status: 'SUBMITTED',
    items,
    customerNotes: data.customerNotes,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  await deps.repos.shoppingRequests.create(request);
  await audit(deps, actor, 'shopping_request.submitted', { type: 'SHOPPING_REQUEST', id: request.id, userId }, undefined, {
    items: request.items.length,
  });
  return withNextAction(request);
}

export async function listCustomerRequests(deps: Deps, userId: string) {
  return (await deps.repos.shoppingRequests.listAllByOwner(userId)).map(withNextAction);
}

export async function getCustomerRequest(deps: Deps, userId: string, id: string) {
  const r = await deps.repos.shoppingRequests.getOwned(id, userId, 'Shopping request');
  const quotations = (await deps.repos.quotations.listAllByOwner(userId)).filter(
    (q) => q.subjectType === 'SHOPPING_REQUEST' && q.subjectId === id && q.status !== 'DRAFT',
  );
  const referenceImages = await Promise.all(
    r.items.flatMap((i) => i.referenceImageKeys.map(async (k) => ({ itemId: i.id, url: await deps.storage.presignDownload(k, 300, safeDownload(k)) }))),
  );
  // Where each purchased item is now: on its way to the warehouse, or stored in the locker.
  const lockerItems = (await deps.repos.items.listAllByOwner(userId))
    .filter((i) => i.shoppingRequestId === id && i.shoppingRequestItemId)
    .map((i) => ({ itemId: i.shoppingRequestItemId!, lockerItemId: i.id, status: i.status }));
  const safe = { ...r, items: r.items.map((i) => (i.shipCheck ? { ...i, shipCheck: customerShipCheck(i.shipCheck) } : i)) };
  return { ...withNextAction(safe), quotations, referenceImages, lockerItems };
}

export async function cancelCustomerRequest(deps: Deps, userId: string, id: string, actor: Actor) {
  const r = await deps.repos.shoppingRequests.getOwned(id, userId, 'Shopping request');
  // Customers may cancel only before anything was purchased on their behalf.
  if (!['SUBMITTED', 'REVIEWING', 'PRICE_VERIFICATION', 'CUSTOMER_APPROVAL_REQUIRED'].includes(r.status)) {
    throw badRequest('This request can no longer be cancelled online. Please contact support.');
  }
  const saved = await deps.repos.shoppingRequests.save({ ...r, status: 'CANCELLED', cancelledReason: 'Cancelled by customer' });
  await audit(deps, actor, 'shopping_request.cancelled', { type: 'SHOPPING_REQUEST', id, userId }, r, saved);
  return withNextAction(saved);
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

export const adminUpdateRequestInput = z.object({
  expectedVersion: z.number().int(),
  status: z.enum(SHOPPING_REQUEST_STATUSES).optional(),
  assignedAgentId: text(100).optional(),
  cancelledReason: text(500).optional(),
  purchases: z
    .array(
      z.object({
        itemId: z.string(),
        supplier: requiredText(120),
        supplierOrderRef: text(120).optional(),
        unitPrice: money,
      }),
    )
    .optional(),
});

export async function adminUpdateRequest(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const data = parse(adminUpdateRequestInput, input);
  const r = await deps.repos.shoppingRequests.getOrThrow(id, 'Shopping request');
  if (r.version !== data.expectedVersion) throw badRequest('Request was modified by someone else. Reload and retry.');
  const next: ShoppingRequest = { ...r };
  if (data.status && data.status !== r.status) {
    assertTransition('ShoppingRequest', SHOPPING_REQUEST_TRANSITIONS, r.status, data.status);
    // Money is never committed on the customer's behalf without an approved quotation.
    if (data.status === 'PURCHASE_IN_PROGRESS' && !r.orderId) throw badRequest('Customer approval (paid order) required before purchasing');
    if (data.status === 'PURCHASE_IN_PROGRESS' && r.orderId) {
      const order = await deps.repos.orders.getOrThrow(r.orderId, 'Order');
      if (order.status !== 'PAID') throw badRequest('Payment must be recorded before purchasing');
    }
    if (data.status === 'CUSTOMER_APPROVAL_REQUIRED' && !r.activeQuotationId) {
      throw badRequest('Send a quotation to request customer approval');
    }
    next.status = data.status;
  }
  if (data.assignedAgentId !== undefined) next.assignedAgentId = data.assignedAgentId || undefined;
  if (data.cancelledReason) next.cancelledReason = data.cancelledReason;
  if (data.purchases?.length) {
    const now = deps.clock.now().toISOString();
    next.items = r.items.map((item) => {
      const p = data.purchases!.find((x) => x.itemId === item.id);
      return p ? { ...item, purchase: { supplier: p.supplier, supplierOrderRef: p.supplierOrderRef, unitPrice: p.unitPrice, purchasedAt: now } } : item;
    });
  }
  const saved = await deps.repos.shoppingRequests.save(next);
  await audit(deps, actor, 'shopping_request.updated', { type: 'SHOPPING_REQUEST', id, userId: r.userId }, r, saved);
  if (saved.status === 'PURCHASED' && r.status !== 'PURCHASED') await createExpectedLockerItems(deps, saved);
  return withNextAction(saved);
}

/**
 * Once the shopper has bought the items they are on their way to the warehouse: register one
 * EXPECTED locker item per request item, so the customer sees them in the locker, warehouse staff
 * can match the parcel when it arrives, and the items become selectable for shipping once stored.
 * Idempotent — a request item that already has a locker item is skipped.
 */
export async function createExpectedLockerItems(deps: Deps, request: ShoppingRequest) {
  if (!request.lockerId) return [];
  const existing = (await deps.repos.items.listAllByOwner(request.userId)).filter((i) => i.shoppingRequestId === request.id);
  const now = deps.clock.now().toISOString();
  const created: LockerItem[] = [];
  for (const item of request.items) {
    if (existing.some((e) => e.shoppingRequestItemId === item.id)) continue;
    const locker: LockerItem = {
      id: newId(),
      lockerId: request.lockerId,
      userId: request.userId,
      source: 'PERSONAL_SHOPPER',
      status: 'EXPECTED',
      productName: item.quantity > 1 ? `${item.productName} (x${item.quantity})` : item.productName,
      seller: item.purchase?.supplier ?? item.preferredStore,
      orderReference: item.purchase?.supplierOrderRef ?? request.requestNumber,
      declaredValue: item.purchase ? { amount: item.purchase.unitPrice.amount * item.quantity, currency: item.purchase.unitPrice.currency } : undefined,
      photos: [],
      restrictionFlags: [],
      shippingEligibility: 'UNVERIFIED',
      ...(item.shipCheck ? { shipCheck: item.shipCheck } : {}),
      shoppingRequestId: request.id,
      shoppingRequestItemId: item.id,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    await deps.repos.items.create(locker);
    created.push(locker);
  }
  return created;
}

export async function adminGetRequest(deps: Deps, id: string) {
  const r = await deps.repos.shoppingRequests.getOrThrow(id, 'Shopping request');
  const [customer, quotations, auditTrail] = await Promise.all([
    deps.repos.users.get(r.userId),
    deps.repos.quotations.listAllByOwner(r.userId),
    deps.repos.audit.forEntity('SHOPPING_REQUEST', id),
  ]);
  const referenceImages = await Promise.all(
    r.items.flatMap((i) => i.referenceImageKeys.map(async (k) => ({ itemId: i.id, url: await deps.storage.presignDownload(k, 300, safeDownload(k)) }))),
  );
  return {
    ...withNextAction(r),
    customer: customer && { userId: customer.userId, fullName: customer.fullName, email: customer.email, country: customer.country, lockerId: customer.lockerId, preferredCurrency: customer.preferredCurrency },
    quotations: quotations.filter((q) => q.subjectType === 'SHOPPING_REQUEST' && q.subjectId === id),
    referenceImages,
    audit: auditTrail,
  };
}

/** Team: re-run the check for one item (e.g. it was not checked in time, or rules changed). */
export async function adminRecheckItem(deps: Deps, id: string, itemId: string, actor: AdminActor) {
  const r = await deps.repos.shoppingRequests.getOrThrow(id, 'Shopping request');
  const item = r.items.find((i) => i.id === itemId);
  if (!item) throw badRequest('Unknown item');
  const dest = await customerDestination(deps, r.userId);
  const destination = dest.destination ?? dest.suggested;
  if (!destination) throw badRequest('The customer has not chosen a destination for the checker yet');
  const shipCheck = await checkItem(deps, { productText: [item.brand, item.productName].filter(Boolean).join(' '), destination, quantity: item.quantity, channel: 'SHOPPING_REQUEST', source: 'STAFF' });
  if (!shipCheck) throw new AppError(503, 'CHECKER_UNAVAILABLE', 'The checker is unavailable right now. Try again later.');
  return saveItemCheck(deps, r, itemId, shipCheck, actor, 'shopping_request.item_checked');
}

/** Team: confirm the checker's result for an item, or override it with a note. */
export async function adminReviewItemCheck(deps: Deps, id: string, itemId: string, input: unknown, actor: AdminActor) {
  const r = await deps.repos.shoppingRequests.getOrThrow(id, 'Shopping request');
  const item = r.items.find((i) => i.id === itemId);
  if (!item) throw badRequest('Unknown item');
  return saveItemCheck(deps, r, itemId, reviewedCheck(item.shipCheck, input, actor, deps.clock.now().toISOString()), actor, 'shopping_request.item_check_reviewed');
}

async function saveItemCheck(deps: Deps, r: ShoppingRequest, itemId: string, shipCheck: NonNullable<ShoppingRequest['items'][number]['shipCheck']>, actor: AdminActor, action: string) {
  const saved = await deps.repos.shoppingRequests.save({ ...r, items: r.items.map((i) => (i.id === itemId ? { ...i, shipCheck } : i)) });
  await audit(deps, actor, action, { type: 'SHOPPING_REQUEST', id: r.id, userId: r.userId }, r, saved);
  return withNextAction(saved);
}
