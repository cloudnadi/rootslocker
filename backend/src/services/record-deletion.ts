/**
 * Deleting a shipment request or a locker item (package) created by mistake: two shipment requests made for one order,
 * a package registered twice. Used by the admin screens (Super Admin, `records:delete`) and by the
 * `records:delete` script, so both show the same preview and apply the same refusals.
 *
 * A shipment is deleted with its tracking events, tracking-number lookup, unapproved quotations and the customer's
 * notifications that link to it; its items go back to STORED. Refused once money is involved: an order, a payment, an
 * approved quotation, or a status from PAID onwards. A locker item is deleted with its notifications; refused while it
 * is in a shipment that stays, or once packed or shipped. Each deleted record is written in full to the audit log.
 *
 * A quotation can be deleted on its own from its admin page once it is CANCELLED, with its notifications; refused if an
 * order was ever made from it (approved, then reopened after an unpaid order), because that order still refers to it.
 */
import type { LockerItem, Quotation, Shipment } from '@rootslocker/shared';
import { z } from 'zod';
import { badRequest } from '../lib/errors';
import { parse } from '../lib/validation';
import { audit } from './audit';
import type { AdminActor, Deps } from './context';

/** Shipment statuses before any money changes hands: the request can be removed without touching payments. */
const DELETABLE_SHIPMENT = ['CONSOLIDATION_REQUESTED', 'PREPARING', 'QUOTATION_PENDING', 'PAYMENT_PENDING', 'CANCELLED'];
/** Item statuses that a deleted shipment request returns to the locker (anything later means it was packed). */
const RETURNABLE_ITEM = ['CONSOLIDATION_REQUESTED', 'STORED'];
const DELETABLE_ITEM = ['EXPECTED', 'RECEIVED', 'INSPECTION_PENDING', 'STORED', 'CONSOLIDATION_REQUESTED'];

export interface ShipmentDeletionPlan {
  shipment: Shipment;
  /** Every item listed on the shipment; `returnsToLocker` marks the ones put back to STORED. */
  items: (Pick<LockerItem, 'id' | 'productName' | 'status' | 'shipmentId'> & { returnsToLocker: boolean })[];
  missingItemIds: string[];
  trackingEvents: number;
  quotations: Pick<Quotation, 'id' | 'quotationNumber' | 'status'>[];
  notificationIds: string[];
  blockers: string[];
}

export interface ItemDeletionPlan {
  item: LockerItem;
  /** Other locker items for the same Personal Shopper request line (they stay). */
  siblings: Pick<LockerItem, 'id' | 'productName' | 'status' | 'createdAt'>[];
  requestNumber?: string;
  requestStatus?: string;
  notificationIds: string[];
  filesLeftInStorage: number;
  warnings: string[];
  blockers: string[];
}

export interface DeletionPlan {
  shipments: ShipmentDeletionPlan[];
  items: ItemDeletionPlan[];
  blocked: boolean;
}

/** Works out what deleting these shipments and items would remove, and anything that stops it. Changes nothing. */
export async function planDeletion(deps: Deps, target: { shipments: Shipment[]; itemIds: string[] }): Promise<DeletionPlan> {
  const deletedShipmentIds = new Set(target.shipments.map((s) => s.id));
  const deletedItemIds = new Set(target.itemIds);
  const notificationsOf = async (userId: string, id: string) =>
    (await deps.repos.notifications.listAllByOwner(userId)).filter((n) => n.link?.includes(`id=${id}`)).map((n) => n.id);

  const shipments: ShipmentDeletionPlan[] = [];
  for (const s of target.shipments) {
    const blockers: string[] = [];
    if (!DELETABLE_SHIPMENT.includes(s.status)) blockers.push(`Status is ${s.status}: payment has been taken or the parcel is packed. Cancel or refund it instead.`);
    const [quotes, orders, payments] = await Promise.all([
      deps.repos.quotations.listAllByOwner(s.userId),
      deps.repos.orders.listAllByOwner(s.userId),
      deps.repos.payments.listAllByOwner(s.userId),
    ]);
    const quotations = quotes.filter((q) => q.subjectType === 'SHIPMENT' && q.subjectId === s.id);
    for (const q of quotations) if (q.status === 'APPROVED') blockers.push(`Quotation ${q.quotationNumber} is APPROVED (the customer accepted a price).`);
    const linkedOrders = orders.filter((o) => o.id === s.orderId || (o.subjectType === 'SHIPMENT' && o.subjectId === s.id));
    for (const o of linkedOrders) {
      blockers.push(`Order ${o.orderNumber} (${o.status}) is linked to it.`);
      for (const p of payments.filter((x) => x.orderId === o.id)) blockers.push(`Payment ${p.paymentId ?? p.id} (${p.status}) on order ${o.orderNumber}.`);
    }
    if (s.orderId && !linkedOrders.length) blockers.push(`It points at order ${s.orderId}.`);
    const items: ShipmentDeletionPlan['items'] = [];
    const missingItemIds: string[] = [];
    for (const id of s.itemIds) {
      const item = await deps.repos.items.get(id);
      if (!item) { missingItemIds.push(id); continue; }
      const ownedHere = item.shipmentId === s.id && !deletedItemIds.has(item.id);
      if (ownedHere && !RETURNABLE_ITEM.includes(item.status)) blockers.push(`Item "${item.productName}" is ${item.status}, not waiting in the locker.`);
      items.push({ id: item.id, productName: item.productName, status: item.status, shipmentId: item.shipmentId, returnsToLocker: ownedHere });
    }
    const trackingEvents = (await deps.repos.shipments.events.list(s.id)).length;
    shipments.push({
      shipment: s, items, missingItemIds, trackingEvents,
      quotations: quotations.map((q) => ({ id: q.id, quotationNumber: q.quotationNumber, status: q.status })),
      notificationIds: await notificationsOf(s.userId, s.id), blockers,
    });
  }

  const items: ItemDeletionPlan[] = [];
  for (const id of target.itemIds) {
    const item = await deps.repos.items.get(id);
    if (!item) {
      const sr = await deps.repos.shoppingRequests.get(id);
      if (sr) throw badRequest(`${id} is shopping request ${sr.requestNumber}, not a locker item. Only locker items (packages) can be deleted here.`);
      throw badRequest(`No locker item with id ${id}.`);
    }
    const blockers: string[] = [];
    const warnings: string[] = [];
    if (!DELETABLE_ITEM.includes(item.status)) blockers.push(`Status is ${item.status}: it has left the warehouse or been packed.`);
    if (item.shipmentId && !deletedShipmentIds.has(item.shipmentId)) {
      const s = await deps.repos.shipments.get(item.shipmentId);
      if (s && s.status !== 'CANCELLED') blockers.push(`It is in shipment ${s.shipmentNumber} (${s.status}). Delete that shipment request first, or remove the item from it.`);
    }
    const owned = await deps.repos.items.listAllByOwner(item.userId);
    const siblings = item.shoppingRequestId
      ? owned.filter((o) => o.id !== item.id && o.shoppingRequestId === item.shoppingRequestId && (!item.shoppingRequestItemId || o.shoppingRequestItemId === item.shoppingRequestItemId))
      : [];
    if (item.shoppingRequestId && !siblings.length) warnings.push('No other locker item exists for this request line, so this is not a duplicate of one.');
    if (siblings.length && siblings.every((o) => deletedItemIds.has(o.id))) warnings.push('Every locker item for this request line is being deleted.');
    const sr = item.shoppingRequestId ? await deps.repos.shoppingRequests.get(item.shoppingRequestId) : undefined;
    items.push({
      item, siblings: siblings.map((o) => ({ id: o.id, productName: o.productName, status: o.status, createdAt: o.createdAt })),
      requestNumber: sr?.requestNumber, requestStatus: sr?.status, notificationIds: await notificationsOf(item.userId, item.id),
      filesLeftInStorage: item.photos.length + (item.invoiceKey ? 1 : 0), warnings, blockers,
    });
  }
  return { shipments, items, blocked: [...shipments, ...items].some((p) => p.blockers.length > 0) };
}

/** Deletes what `plan` lists. Refuses a blocked plan. Returns notes worth showing afterwards. */
export async function applyDeletion(deps: Deps, plan: DeletionPlan, actor: AdminActor, reason: string): Promise<string[]> {
  if (plan.blocked) throw badRequest('Nothing was deleted: some records cannot be deleted (see the reasons listed).');
  const notes: string[] = [];
  for (const p of plan.shipments) {
    const s = p.shipment;
    const returned: string[] = [];
    for (const i of p.items) {
      if (!i.returnsToLocker) continue;
      const fresh = await deps.repos.items.getOrThrow(i.id, 'Item');
      if (fresh.shipmentId !== s.id) continue;
      await deps.repos.items.save({ ...fresh, status: 'STORED', shipmentId: undefined });
      returned.push(i.id);
    }
    for (const q of p.quotations) await deps.repos.quotations.delete(q.id);
    for (const id of p.notificationIds) await deps.repos.notifications.delete(id);
    const events = await deps.repos.shipments.events.deleteAll(s.id);
    await deps.repos.shipments.deleteWithLookup(s);
    await audit(deps, actor, 'shipment.deleted', { type: 'SHIPMENT', id: s.id, userId: s.userId }, { shipment: s, quotations: p.quotations }, {
      reason, itemsReturnedToLocker: returned, trackingEvents: events, notifications: p.notificationIds.length,
    });
  }
  for (const p of plan.items) {
    const i = p.item;
    for (const id of p.notificationIds) await deps.repos.notifications.delete(id);
    await deps.repos.items.delete(i.id);
    await audit(deps, actor, 'locker_item.deleted', { type: 'LOCKER_ITEM', id: i.id, userId: i.userId }, i, { reason, notifications: p.notificationIds.length });
    if (p.requestStatus === 'PURCHASED' && i.status === 'EXPECTED') {
      const stillExpected = (await deps.repos.items.listAllByOwner(i.userId)).some((o) => o.shoppingRequestId === i.shoppingRequestId && o.status === 'EXPECTED');
      if (!stillExpected) notes.push(`Request ${p.requestNumber} is PURCHASED and has no expected packages left; if all have arrived, move it to RECEIVED.`);
    }
  }
  return notes;
}

// ---- admin screens: one record at a time, confirmed by typing its number / id ------------------------------------------

const deleteInput = z.object({
  reason: z.string().trim().min(3, 'Give a reason (kept in the audit log).').max(500),
  /** The shipment or quotation number, or the locker item id, typed by the staff member to confirm. */
  confirm: z.string().trim(),
});

export async function previewShipmentDeletion(deps: Deps, id: string) {
  const s = await deps.repos.shipments.getOrThrow(id, 'Shipment');
  return (await planDeletion(deps, { shipments: [s], itemIds: [] })).shipments[0]!;
}

export async function deleteShipment(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const { reason, confirm } = parse(deleteInput, input);
  const s = await deps.repos.shipments.getOrThrow(id, 'Shipment');
  if (confirm.toUpperCase() !== s.shipmentNumber.toUpperCase()) throw badRequest(`Type the shipment number ${s.shipmentNumber} to confirm.`);
  const plan = await planDeletion(deps, { shipments: [s], itemIds: [] });
  if (plan.blocked) throw badRequest(`Cannot delete ${s.shipmentNumber}: ${plan.shipments[0]!.blockers.join(' ')}`);
  const notes = await applyDeletion(deps, plan, actor, reason);
  return { deleted: true, shipmentNumber: s.shipmentNumber, itemsReturnedToLocker: plan.shipments[0]!.items.filter((i) => i.returnsToLocker).length, notes };
}

export async function previewItemDeletion(deps: Deps, id: string) {
  await deps.repos.items.getOrThrow(id, 'Item');
  return (await planDeletion(deps, { shipments: [], itemIds: [id] })).items[0]!;
}

export async function deleteLockerItem(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const { reason, confirm } = parse(deleteInput, input);
  const item = await deps.repos.items.getOrThrow(id, 'Item');
  if (confirm !== item.id && confirm.toUpperCase() !== 'DELETE') throw badRequest('Type DELETE to confirm.');
  const plan = await planDeletion(deps, { shipments: [], itemIds: [id] });
  if (plan.blocked) throw badRequest(`Cannot delete "${item.productName}": ${plan.items[0]!.blockers.join(' ')}`);
  const notes = await applyDeletion(deps, plan, actor, reason);
  return { deleted: true, id, lockerId: item.lockerId, notes };
}

async function planQuotationDeletion(deps: Deps, q: Quotation) {
  const [orders, notifications] = await Promise.all([
    deps.repos.orders.listAllByOwner(q.userId),
    deps.repos.notifications.listAllByOwner(q.userId),
  ]);
  const blockers: string[] = [];
  if (q.status !== 'CANCELLED') blockers.push(`Status is ${q.status}: only a cancelled quotation can be deleted.`);
  for (const o of orders.filter((x) => x.quotationId === q.id)) blockers.push(`Order ${o.orderNumber} (${o.status}) was made from it.`);
  return { notificationIds: notifications.filter((n) => n.link?.includes(`id=${q.id}`)).map((n) => n.id), blockers };
}

export async function previewQuotationDeletion(deps: Deps, id: string) {
  return planQuotationDeletion(deps, await deps.repos.quotations.getOrThrow(id, 'Quotation'));
}

export async function deleteQuotation(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const { reason, confirm } = parse(deleteInput, input);
  const q = await deps.repos.quotations.getOrThrow(id, 'Quotation');
  if (confirm.toUpperCase() !== q.quotationNumber.toUpperCase()) throw badRequest(`Type the quotation number ${q.quotationNumber} to confirm.`);
  const plan = await planQuotationDeletion(deps, q);
  if (plan.blockers.length) throw badRequest(`Cannot delete ${q.quotationNumber}: ${plan.blockers.join(' ')}`);
  for (const n of plan.notificationIds) await deps.repos.notifications.delete(n);
  await deps.repos.quotations.delete(q.id);
  await audit(deps, actor, 'quotation.deleted', { type: 'QUOTATION', id: q.id, userId: q.userId }, q, { reason, notifications: plan.notificationIds.length });
  return { deleted: true, quotationNumber: q.quotationNumber };
}
