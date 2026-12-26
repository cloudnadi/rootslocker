import { z } from 'zod';
import {
  SHOPPING_REQUEST_NEXT_ACTION,
  SHOPPING_REQUEST_STATUSES,
  SHOPPING_REQUEST_TRANSITIONS,
  assertTransition,
  DEFAULT_CONFIG,
  type LinkedShoppingRequest,
  type LockerItem,
  type PurchaseDocument,
  type Quotation,
  type Shipment,
  type ShoppingRequest,
  type ShoppingRequestSource,
  customerShipCheck,
  purchaseEntriesOf,
  purchaseSuppliersOf,
  purchaseTotalOf,
  type Money,
  type ShoppingRequestItem,
} from '@rootslocker/shared';
import { AppError, badRequest, notFound } from '../lib/errors';
import { humanRef, newId } from '../lib/ids';
import { httpUrl, money, parse, requiredText, text } from '../lib/validation';
import { ALLOWED_UPLOAD_TYPES, MAX_UPLOAD_BYTES } from '../integrations/storage';
import { audit } from './audit';
import { REJECTED_MESSAGE, assertReferenceImagesVerified, safeDownload, verifyOwnUpload, verifyStoredUpload } from './uploads';
import type { Actor, AdminActor, Deps } from './context';
import { getActiveProfile } from './profile';
import { checkItem, customerDestination, notShippableItems, providedCheckInput, reviewedCheck, shipCheckConfirmError, withinBudget } from './ship-check';
import { subjectCompleted } from './rewards-hooks';
import { notify } from './notifications';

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

/** Customers never see how a request was created or which staff member created it. */
function forCustomer<T extends ShoppingRequest>(r: T): Omit<T, 'requestSource' | 'createdByStaff' | 'submissionKey'> {
  const { requestSource: _s, createdByStaff: _c, submissionKey: _k, ...rest } = r;
  return rest;
}

/** Who a request is being created by, when that is not the customer. Set by code, never read from the request body. */
interface StaffOrigin {
  source: Exclude<ShoppingRequestSource, 'customer_portal'>;
  staff: AdminActor;
  submissionKey: string;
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

/** The customer's own submission (POST /me/shopping-requests, and "request these" from the shopping list). */
export async function createShoppingRequest(deps: Deps, userId: string, input: unknown, actor: Actor) {
  const request = await createRequest(deps, userId, input, actor);
  // Acknowledge a request the customer sent themselves (staff requests have their own, optional, message).
  await notify(deps, userId, 'SHOPPING_REQUEST_RECEIVED', { requestNumber: request.requestNumber, itemCount: itemCountLabel(request) }, `/account/shopping-requests/view/?id=${request.id}`);
  return withNextAction(forCustomer(request) as ShoppingRequest);
}

const itemCountLabel = (request: Pick<ShoppingRequest, 'items'>) => `${request.items.length} ${request.items.length === 1 ? 'item' : 'items'}`;

/**
 * The one place a shopping request is created, for the customer and for staff acting on their behalf, so
 * validation, the "Can I ship this?" check, the reference number, the first status and the audit entry are the same.
 */
async function createRequest(deps: Deps, userId: string, input: unknown, actor: Actor, staffOrigin?: StaffOrigin): Promise<ShoppingRequest> {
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
    requestSource: staffOrigin?.source ?? 'customer_portal',
    ...(staffOrigin ? { createdByStaff: { id: staffOrigin.staff.id, email: staffOrigin.staff.email }, submissionKey: staffOrigin.submissionKey } : {}),
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  await deps.repos.shoppingRequests.create(request);
  await audit(deps, actor, 'shopping_request.submitted', { type: 'SHOPPING_REQUEST', id: request.id, userId }, undefined, {
    items: request.items.length,
    requestNumber: request.requestNumber,
    requestSource: request.requestSource,
  });
  return request;
}

export async function listCustomerRequests(deps: Deps, userId: string) {
  return (await deps.repos.shoppingRequests.listAllByOwner(userId)).map((r) => withNextAction(forCustomer(r) as ShoppingRequest));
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
  const { purchaseDocuments: _docs, priceAdjustment, ...rest } = forCustomer(r) as ShoppingRequest;
  const safe = { ...rest, items: r.items.map((i) => (i.shipCheck ? { ...i, shipCheck: customerShipCheck(i.shipCheck) } : i)) };
  const config = await deps.repos.config.get();
  return {
    ...(withNextAction(safe as ShoppingRequest) as Omit<ReturnType<typeof withNextAction>, 'priceAdjustment' | 'purchaseDocuments'>),
    quotations,
    referenceImages,
    lockerItems,
    // The shop invoices and photos of what we bought, and how the shop bill compares with the quote.
    purchaseDocuments: await purchaseDocumentLinks(deps, r),
    ...(priceAdjustment ? { priceAdjustment: { quotedProductInr: priceAdjustment.quotedProductInr, actualProductInr: priceAdjustment.actualProductInr, differenceInr: priceAdjustment.differenceInr, applied: !!priceAdjustment.appliedQuotationId } } : {}),
    priceTolerancePct: config.personalShopperPriceTolerancePct ?? DEFAULT_CONFIG.personalShopperPriceTolerancePct,
  };
}

export async function cancelCustomerRequest(deps: Deps, userId: string, id: string, actor: Actor) {
  const r = await deps.repos.shoppingRequests.getOwned(id, userId, 'Shopping request');
  // Customers may cancel only before anything was purchased on their behalf.
  if (!['SUBMITTED', 'REVIEWING', 'PRICE_VERIFICATION', 'CUSTOMER_APPROVAL_REQUIRED'].includes(r.status)) {
    throw badRequest('This request can no longer be cancelled online. Please contact support.');
  }
  const saved = await deps.repos.shoppingRequests.save({ ...r, status: 'CANCELLED', cancelledReason: 'Cancelled by customer' });
  await audit(deps, actor, 'shopping_request.cancelled', { type: 'SHOPPING_REQUEST', id, userId }, r, saved);
  return withNextAction(forCustomer(saved) as ShoppingRequest);
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

/** Staff: upload a reference image for a customer's request (stored under the customer's own prefix, like their own uploads). */
export async function adminPresignReferenceImage(deps: Deps, customerId: string, input: unknown, actor: AdminActor) {
  await getActiveProfile(deps, customerId);
  const presigned = await presignReferenceImage(deps, customerId, input);
  await audit(deps, actor, 'shopping_request.reference_image.presigned', { type: 'USER', id: customerId, userId: customerId });
  return presigned;
}

export async function adminVerifyReferenceImage(deps: Deps, customerId: string, input: unknown) {
  await getActiveProfile(deps, customerId);
  return verifyOwnUpload(deps, customerId, input);
}

export const adminCreateRequestInput = shoppingRequestInput.extend({
  /** The customer the request is for. Checked against the customer records; never trusted as-is. */
  customerId: z.string().min(1).max(100),
  /** Generated once per form by the browser; submitting the same key again returns the request already created. */
  submissionKey: z.string().min(8).max(100),
  requestSource: z.enum(['admin_created', 'customer_support']).optional(),
  notifyCustomer: z.boolean().default(false),
});

/**
 * Staff: register a shopping request for a customer who contacted us another way (WhatsApp, e-mail, phone).
 * The request is created exactly as if the customer had sent it, then marked with how and by whom.
 */
export async function adminCreateRequestForCustomer(deps: Deps, input: unknown, actor: AdminActor, roles: readonly string[] = []) {
  const data = parse(adminCreateRequestInput, input);
  const { customerId, submissionKey, requestSource, notifyCustomer, ...body } = data;
  const customer = await deps.repos.users.get(customerId);
  if (!customer) throw badRequest('Choose an existing customer for this request.');

  // A double click, a retry or a second tab sends the same key: return what was created the first time.
  const earlier = (await deps.repos.shoppingRequests.listAllByOwner(customerId)).find((r) => r.submissionKey === submissionKey);
  if (earlier) return { request: withNextAction(earlier), duplicate: true, customerNotified: false };

  const source = requestSource ?? (roles.length > 0 && roles.every((r) => r === 'SUPPORT') ? 'customer_support' : 'admin_created');
  const request = await createRequest(deps, customerId, body, actor, { source, staff: actor, submissionKey });
  await audit(deps, actor, 'shopping_request.created_on_behalf', { type: 'SHOPPING_REQUEST', id: request.id, userId: customerId }, undefined, {
    requestNumber: request.requestNumber,
    requestSource: source,
    customerId,
    notifyCustomer,
  });
  if (notifyCustomer) {
    await notify(deps, customerId, 'SHOPPING_REQUEST_REGISTERED', { requestNumber: request.requestNumber, itemCount: itemCountLabel(request) }, `/account/shopping-requests/view/?id=${request.id}`);
  }
  return { request: withNextAction(request), duplicate: false, customerNotified: notifyCustomer };
}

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
  /** The purchases of a line, one entry per supplier (the total paid to each). Replaces the line's recorded purchases. */
  purchaseEntries: z
    .array(
      z.object({
        itemId: z.string(),
        entries: z.array(z.object({ supplier: requiredText(120), supplierOrderRef: text(120).optional(), amount: money })).min(1).max(10),
      }),
    )
    .max(20)
    .optional(),
  /** Staff correct an item's notes (an empty text clears them). The change is in the audit trail with the old text. */
  itemNotes: z.array(z.object({ itemId: z.string(), notes: text(1000) })).max(20).optional(),
});

export async function adminUpdateRequest(deps: Deps, id: string, input: unknown, actor: AdminActor, opts: { allowClosedNotes?: boolean } = {}) {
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
  const known = new Set(r.items.map((i) => i.id));
  for (const id of [...(data.purchases ?? []), ...(data.purchaseEntries ?? []), ...(data.itemNotes ?? [])].map((x) => x.itemId)) {
    if (!known.has(id)) throw badRequest('That item is not in this request.');
  }
  if (data.purchases?.length || data.purchaseEntries?.length) {
    const now = deps.clock.now().toISOString();
    const replace = (item: ShoppingRequestItem, entries: { supplier: string; supplierOrderRef?: string; amount: Money }[]): ShoppingRequestItem => {
      if (new Set(entries.map((e) => e.amount.currency)).size > 1) throw badRequest('All purchases of a line must be in one currency.');
      const before = purchaseEntriesOf(item);
      const { purchase: _legacy, ...rest } = item;
      // Correcting a purchase keeps the date it was first recorded.
      return { ...rest, purchases: entries.map((e, n) => ({ supplier: e.supplier, supplierOrderRef: e.supplierOrderRef, amount: e.amount, purchasedAt: before[n]?.purchasedAt ?? before[0]?.purchasedAt ?? now })) };
    };
    next.items = next.items.map((item) => {
      const many = data.purchaseEntries?.find((x) => x.itemId === item.id);
      if (many) return replace(item, many.entries);
      // One supplier with a unit price (the older form): the line's total is the unit price times the quantity.
      const p = data.purchases?.find((x) => x.itemId === item.id);
      return p ? replace(item, [{ supplier: p.supplier, supplierOrderRef: p.supplierOrderRef, amount: { amount: p.unitPrice.amount * item.quantity, currency: p.unitPrice.currency } }]) : item;
    });
  }
  if (data.itemNotes?.length) {
    if (!opts.allowClosedNotes && ['CANCELLED', 'COMPLETED'].includes(r.status)) throw badRequest(`Notes cannot be changed on a ${r.status.toLowerCase()} request.`);
    next.items = next.items.map((item) => {
      const n = data.itemNotes!.find((x) => x.itemId === item.id);
      if (!n) return item;
      const { notes: _old, ...rest } = item;
      return { ...rest, ...(n.notes.trim() ? { notes: n.notes.trim() } : {}) };
    });
  }
  const saved = await deps.repos.shoppingRequests.save(next);
  await audit(deps, actor, 'shopping_request.updated', { type: 'SHOPPING_REQUEST', id, userId: r.userId }, r, saved);
  if (saved.status === 'PURCHASED' && r.status !== 'PURCHASED') await createExpectedLockerItems(deps, saved);
  if (['RECEIVED', 'COMPLETED'].includes(saved.status) && !['RECEIVED', 'COMPLETED'].includes(r.status)) await subjectCompleted(deps, saved.orderId);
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
      seller: purchaseSuppliersOf(item) || item.preferredStore,
      orderReference: [...new Set(purchaseEntriesOf(item).map((e) => e.supplierOrderRef).filter(Boolean))].join(', ') || request.requestNumber,
      declaredValue: purchaseTotalOf(item),
      photos: [],
      // The shop's invoice goes with the item, for the customs declaration.
      ...(firstInvoiceKey(request) ? { invoiceKey: firstInvoiceKey(request) } : {}),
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
    purchaseDocuments: await purchaseDocumentLinks(deps, r),
    quotedProductInr: quotedProductInr(quotations.find((q) => q.subjectType === 'SHOPPING_REQUEST' && q.subjectId === id && q.status === 'APPROVED')),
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

// ---------------------------------------------------------------------------------------------------------------
// After purchase: the shop's invoice and photos for the customer, and the shop bill against the quote.
// ---------------------------------------------------------------------------------------------------------------

const PURCHASED_STATUSES = ['PURCHASE_IN_PROGRESS', 'PURCHASED', 'RECEIVED', 'COMPLETED'];
const purchasePrefix = (r: ShoppingRequest) => `shopping/${r.id}/purchase/`;
const firstInvoiceKey = (r: ShoppingRequest) => r.purchaseDocuments?.find((d) => d.kind === 'INVOICE')?.s3Key;

async function purchaseDocumentLinks(deps: Deps, r: ShoppingRequest) {
  return Promise.all(
    (r.purchaseDocuments ?? []).map(async (d) => ({ id: d.id, kind: d.kind, contentType: d.contentType, uploadedAt: d.uploadedAt, url: await deps.storage.presignDownload(d.s3Key, 300, safeDownload(d.s3Key)) })),
  );
}

/** The product price on a quotation (INR paise): its product lines. */
export function quotedProductInr(q?: Pick<Quotation, 'lines'>): number | undefined {
  if (!q) return undefined;
  return q.lines.filter((l) => l.code === 'PRODUCT').reduce((s, l) => s + l.amount, 0);
}

const purchaseDocInput = z.object({
  kind: z.enum(['INVOICE', 'PHOTO']),
  contentType: z.string().refine((t) => !!ALLOWED_UPLOAD_TYPES[t], 'Use a JPEG, PNG, WebP or PDF file.'),
  contentLength: z.number().int().positive('The file is empty.').max(MAX_UPLOAD_BYTES, 'The file is larger than 10 MB.'),
});

function assertPurchased(r: ShoppingRequest) {
  if (!PURCHASED_STATUSES.includes(r.status)) throw badRequest('Purchase documents and the shop bill can be added once the purchase has started');
}

/** Team: a pre-signed upload for a shop invoice or a photo of the purchased items. */
export async function presignPurchaseDocument(deps: Deps, id: string, input: unknown) {
  const data = parse(purchaseDocInput, input);
  const r = await deps.repos.shoppingRequests.getOrThrow(id, 'Shopping request');
  assertPurchased(r);
  const documentId = newId();
  const key = `${purchasePrefix(r)}${data.kind.toLowerCase()}-${documentId}.${ALLOWED_UPLOAD_TYPES[data.contentType]}`;
  return { documentId, ...(await deps.storage.presignUpload(key, data.contentType, data.contentLength)) };
}

/** Team: confirm an uploaded invoice or photo. The file is checked (real type and size) before the customer can see it. */
export async function confirmPurchaseDocument(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const data = parse(z.object({ documentId: z.string().min(10), kind: z.enum(['INVOICE', 'PHOTO']), key: z.string().min(1).max(300) }), input);
  const r = await deps.repos.shoppingRequests.getOrThrow(id, 'Shopping request');
  assertPurchased(r);
  if (!data.key.startsWith(purchasePrefix(r))) throw badRequest('This file does not belong to this request');
  const verdict = await verifyStoredUpload(deps.storage, data.key);
  if (!verdict) throw badRequest('The file was not uploaded. Please upload it again.');
  if (!verdict.ok) throw new AppError(400, 'UPLOAD_REJECTED', REJECTED_MESSAGE);
  const doc: PurchaseDocument = { id: data.documentId, kind: data.kind, s3Key: data.key, contentType: verdict.contentType, uploadedAt: deps.clock.now().toISOString(), uploadedBy: actor.id };
  const saved = await deps.repos.shoppingRequests.save({ ...r, purchaseDocuments: [...(r.purchaseDocuments ?? []).filter((d) => d.id !== doc.id), doc] });
  // The first shop invoice also goes on the request's locker items that have none yet (customs declaration).
  if (doc.kind === 'INVOICE') {
    for (const item of (await deps.repos.items.listAllByOwner(r.userId)).filter((i) => i.shoppingRequestId === r.id && !i.invoiceKey)) {
      await deps.repos.items.save({ ...item, invoiceKey: doc.s3Key });
    }
  }
  await audit(deps, actor, 'shopping_request.purchase_document.added', { type: 'SHOPPING_REQUEST', id, userId: r.userId }, undefined, { kind: doc.kind, documentId: doc.id });
  return withNextAction(saved);
}

/** Team: remove an invoice or photo added by mistake. */
export async function removePurchaseDocument(deps: Deps, id: string, documentId: string, actor: AdminActor) {
  const r = await deps.repos.shoppingRequests.getOrThrow(id, 'Shopping request');
  const doc = r.purchaseDocuments?.find((d) => d.id === documentId);
  if (!doc) throw notFound('Purchase document');
  const saved = await deps.repos.shoppingRequests.save({ ...r, purchaseDocuments: r.purchaseDocuments!.filter((d) => d.id !== documentId) });
  for (const item of (await deps.repos.items.listAllByOwner(r.userId)).filter((i) => i.shoppingRequestId === r.id && i.invoiceKey === doc.s3Key)) {
    const next = firstInvoiceKey(saved);
    await deps.repos.items.save({ ...item, invoiceKey: next });
  }
  await deps.storage.remove(doc.s3Key);
  await audit(deps, actor, 'shopping_request.purchase_document.removed', { type: 'SHOPPING_REQUEST', id, userId: r.userId }, { kind: doc.kind, documentId }, undefined);
  return withNextAction(saved);
}

/**
 * Team: record what the shops actually billed (GST included). The difference from the quoted product price is added
 * to (or deducted from) the customer's final bill: the next shipping quotation for these items. A bill more than the
 * allowed % above the quote needs the customer's approval first (Personal Shopping Terms).
 */
export async function recordActualPrice(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const data = parse(z.object({ actualProductInr: z.number().int().nonnegative().max(1e11), customerApprovedOverage: z.boolean().optional() }), input);
  const r = await deps.repos.shoppingRequests.getOrThrow(id, 'Shopping request');
  assertPurchased(r);
  if (r.priceAdjustment?.appliedQuotationId) throw badRequest('The price difference is already on an approved shipping quotation');
  const approved = (await deps.repos.quotations.listAllByOwner(r.userId)).find((q) => q.subjectType === 'SHOPPING_REQUEST' && q.subjectId === id && q.status === 'APPROVED');
  const quoted = quotedProductInr(approved);
  if (quoted === undefined) throw badRequest('No approved quotation with a product price for this request');
  const config = await deps.repos.config.get();
  const tolerance = config.personalShopperPriceTolerancePct ?? DEFAULT_CONFIG.personalShopperPriceTolerancePct;
  const limit = Math.round(quoted * (1 + tolerance / 100));
  if (data.actualProductInr > limit && !data.customerApprovedOverage) {
    throw badRequest(`The shop bill is more than ${tolerance}% above the quoted product price (limit ₹${(limit / 100).toLocaleString('en-IN')}). Get the customer's approval first, then tick "Customer approved".`);
  }
  const priceAdjustment = {
    quotedProductInr: quoted,
    actualProductInr: data.actualProductInr,
    differenceInr: data.actualProductInr - quoted,
    ...(data.actualProductInr > limit ? { customerApprovedOverage: true } : {}),
    recordedAt: deps.clock.now().toISOString(),
    recordedBy: actor.id,
  };
  const saved = await deps.repos.shoppingRequests.save({ ...r, priceAdjustment });
  await audit(deps, actor, 'shopping_request.actual_price.recorded', { type: 'SHOPPING_REQUEST', id, userId: r.userId }, r.priceAdjustment, priceAdjustment);
  return withNextAction(saved);
}

/**
 * Price differences still to be billed for a shipment: one per shopping request whose items are in it, recorded and
 * not yet on an approved quotation. A request split over several shipments is billed once, on the first quotation.
 */
export async function pendingPriceAdjustments(deps: Deps, shipment: Pick<Shipment, 'userId' | 'itemIds'>): Promise<{ requestId: string; label: string; amountInr: number }[]> {
  const items = (await deps.repos.items.listAllByOwner(shipment.userId)).filter((i) => shipment.itemIds.includes(i.id) && i.shoppingRequestId);
  const ids = [...new Set(items.map((i) => i.shoppingRequestId!))];
  const out: { requestId: string; label: string; amountInr: number }[] = [];
  for (const rid of ids) {
    const r = await deps.repos.shoppingRequests.get(rid);
    const a = r?.priceAdjustment;
    if (!r || !a || a.appliedQuotationId || a.differenceInr === 0) continue;
    const inr = (p: number) => `₹${(p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
    out.push({
      requestId: r.id,
      label: `Personal Shopper price difference (${r.requestNumber}): shop bill ${inr(a.actualProductInr)}, quoted ${inr(a.quotedProductInr)}`,
      amountInr: a.differenceInr,
    });
  }
  return out;
}

/**
 * The shopping requests whose goods are in a shipment, from the customer's own records. A cancelled shipment has none:
 * its items went back to the locker and may be in another shipment.
 */
export function requestsInShipment(shipment: Shipment, items: LockerItem[], requests: ShoppingRequest[], shipments: Shipment[]): LinkedShoppingRequest[] {
  if (shipment.status === 'CANCELLED') return [];
  return [...requests].sort((a, b) => a.requestNumber.localeCompare(b.requestNumber)).flatMap((r) => {
    const all = items.filter((i) => i.shoppingRequestId === r.id);
    const here = all.filter((i) => shipment.itemIds.includes(i.id));
    if (!here.length) return [];
    const otherShipments = shipments
      .filter((s) => s.id !== shipment.id && s.status !== 'CANCELLED' && all.some((i) => s.itemIds.includes(i.id)))
      .map((s) => ({ id: s.id, shipmentNumber: s.shipmentNumber }));
    return [{ id: r.id, requestNumber: r.requestNumber, status: r.status, itemNames: here.map((i) => i.productName), otherShipments }];
  });
}

export async function linkedShoppingRequests(deps: Deps, shipment: Shipment) {
  const [items, requests, shipments] = await Promise.all([
    deps.repos.items.listAllByOwner(shipment.userId),
    deps.repos.shoppingRequests.listAllByOwner(shipment.userId),
    deps.repos.shipments.listAllByOwner(shipment.userId),
  ]);
  return requestsInShipment(shipment, items, requests, shipments);
}

/** Marks requests' price differences as billed on an approved quotation. */
export async function markPriceAdjustmentsApplied(deps: Deps, requestIds: string[], quotationId: string) {
  for (const rid of requestIds) {
    const r = await deps.repos.shoppingRequests.get(rid);
    if (r?.priceAdjustment && !r.priceAdjustment.appliedQuotationId) {
      await deps.repos.shoppingRequests.save({ ...r, priceAdjustment: { ...r.priceAdjustment, appliedQuotationId: quotationId } });
    }
  }
}
