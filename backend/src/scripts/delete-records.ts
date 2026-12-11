/**
 * Deletes shipment requests and locker items (packages) created by mistake, e.g. two shipment requests made for one
 * order, or a package registered twice. Shows everything that would be removed and changes nothing unless you pass
 * --apply. Production data: run the dry run first, read it, then run it again with --apply.
 *
 *   npm run records:delete -- --by you@rootslocker.com --shipment SH-RAP67A --shipment SH-13KQPY --reason "…"          # dry run
 *   npm run records:delete -- --by you@rootslocker.com --item 01M9JVPDB0M1RFSJ6Z6JS9T3SA --reason "…"                   # dry run
 *   npm run records:delete -- --by you@rootslocker.com --shipment SH-RAP67A --item <id> --reason "…" --apply            # delete
 *
 * A shipment request (--shipment <number>, repeatable) is deleted with its tracking events, its tracking-number
 * lookup, its unapproved quotations and the customer's notifications that link to it. Its items go back to STORED in
 * the locker, so a new shipment can be made from them. Refused once money is involved: an order, a payment or an
 * approved quotation, or a status from PAID onwards (cancel or refund those in Admin → Shipments instead).
 *
 * A locker item (--item <id>, repeatable; the id is in the item page's address, ?id=…) is deleted with the customer's
 * notifications that link to it. Refused while it is in a shipment that stays, or once it has been shipped. Uploaded
 * photo / invoice files stay in S3. Other locker items for the same Personal Shopper request line are listed, so you
 * can see the item is the duplicate and not the only one.
 *
 * Each deleted record is written to the audit log in full (`shipment.deleted`, `locker_item.deleted`), so it can be
 * looked up later. The audit log itself is never deleted.
 *
 *   --by <email>       who is doing this, recorded in the audit log (required)
 *   --reason <text>    why (required; kept in the audit log)
 *   --apply            delete (default: dry run). Asks you to type DELETE to confirm.
 *   --yes              skip that question
 *
 * Uses the API's configuration: STAGE, TABLE_NAME and AWS credentials (see docs/admin-guide.md).
 */
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import type { LockerItem, Quotation, Shipment } from '@rootslocker/shared';
import { createDeps } from '../container';
import type { EmailSender } from '../integrations/email';
import type { FileStorage } from '../integrations/storage';
import { audit } from '../services/audit';
import type { AdminActor, Deps } from '../services/context';

export interface DeleteIo {
  out: (line?: string) => void;
  ask: (question: string) => Promise<string>;
  env: Record<string, string | undefined>;
}

/** Shipment statuses before any money changes hands: the request can be removed without touching payments. */
const DELETABLE_SHIPMENT = ['CONSOLIDATION_REQUESTED', 'PREPARING', 'QUOTATION_PENDING', 'PAYMENT_PENDING', 'CANCELLED'];
/** Item statuses that a deleted shipment request returns to the locker (anything later means it was packed). */
const RETURNABLE_ITEM = ['CONSOLIDATION_REQUESTED', 'STORED'];
const DELETABLE_ITEM = ['EXPECTED', 'RECEIVED', 'INSPECTION_PENDING', 'STORED', 'CONSOLIDATION_REQUESTED'];

interface ShipmentPlan {
  shipment: Shipment;
  items: LockerItem[];
  missingItemIds: string[];
  events: number;
  quotations: Quotation[];
  notificationIds: string[];
  blockers: string[];
}

interface ItemPlan {
  item: LockerItem;
  siblings: LockerItem[];
  requestNumber?: string;
  requestStatus?: string;
  notificationIds: string[];
  blockers: string[];
}

export async function run(deps: Deps, args: string[], io: DeleteIo) {
  const opt = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 && args[i + 1] && !args[i + 1]!.startsWith('--') ? args[i + 1] : undefined;
  };
  const many = (name: string) => args.flatMap((a, i) => (a === `--${name}` && args[i + 1] && !args[i + 1]!.startsWith('--') ? [args[i + 1]!] : []));
  const flag = (name: string) => args.includes(`--${name}`);
  const out = io.out;

  const by = opt('by');
  if (!by?.includes('@')) throw new Error('Pass --by <your staff e-mail>: it is recorded in the audit log.');
  const reason = opt('reason')?.trim();
  if (!reason) throw new Error('Pass --reason "<why>": it is kept in the audit log.');
  const shipmentNumbers = [...new Set(many('shipment').map((s) => s.trim().toUpperCase()))];
  const itemIds = [...new Set(many('item').map((s) => s.trim()))];
  if (!shipmentNumbers.length && !itemIds.length) throw new Error('Nothing to delete: give --shipment <SH-…> and/or --item <locker item id>.');
  const apply = flag('apply');
  const actor: AdminActor = { type: 'ADMIN', id: `script:records-delete:${by}`, email: by };
  out(`Stage: ${io.env.STAGE ?? 'local'}   Table: ${io.env.TABLE_NAME ?? '(in-memory)'}`);

  // ---- look everything up first; nothing is changed until every record has passed its checks --------------------------
  const shipments: Shipment[] = [];
  for (const no of shipmentNumbers) {
    const s = await deps.repos.shipments.findByNumber(no);
    if (!s) throw new Error(`No shipment ${no}. If it exists, this script is not connected to your real table (check STAGE and TABLE_NAME).`);
    shipments.push(s);
  }
  const deletedShipmentIds = new Set(shipments.map((s) => s.id));
  const deletedItemIds = new Set(itemIds);
  const notificationsOf = async (userId: string, id: string) =>
    (await deps.repos.notifications.listAllByOwner(userId)).filter((n) => n.link?.includes(`id=${id}`)).map((n) => n.id);

  const shipmentPlans: ShipmentPlan[] = [];
  for (const s of shipments) {
    const blockers: string[] = [];
    if (!DELETABLE_SHIPMENT.includes(s.status)) blockers.push(`status is ${s.status}: payment has been taken or the parcel is packed. Use Admin → Shipments (cancel / refund) instead.`);
    const [quotes, orders, payments] = await Promise.all([
      deps.repos.quotations.listAllByOwner(s.userId),
      deps.repos.orders.listAllByOwner(s.userId),
      deps.repos.payments.listAllByOwner(s.userId),
    ]);
    const quotations = quotes.filter((q) => q.subjectType === 'SHIPMENT' && q.subjectId === s.id);
    for (const q of quotations) if (q.status === 'APPROVED') blockers.push(`quotation ${q.quotationNumber} is APPROVED (the customer accepted a price).`);
    const linkedOrders = orders.filter((o) => o.id === s.orderId || (o.subjectType === 'SHIPMENT' && o.subjectId === s.id));
    for (const o of linkedOrders) {
      blockers.push(`order ${o.orderNumber} (${o.status}) is linked to it.`);
      for (const p of payments.filter((x) => x.orderId === o.id)) blockers.push(`payment ${p.paymentId ?? p.id} (${p.status}) on order ${o.orderNumber}.`);
    }
    if (s.orderId && !linkedOrders.length) blockers.push(`it points at order ${s.orderId}.`);
    const items: LockerItem[] = [];
    const missingItemIds: string[] = [];
    for (const id of s.itemIds) {
      const item = await deps.repos.items.get(id);
      if (!item) { missingItemIds.push(id); continue; }
      items.push(item);
      if (item.shipmentId === s.id && !deletedItemIds.has(item.id) && !RETURNABLE_ITEM.includes(item.status)) {
        blockers.push(`item "${item.productName}" is ${item.status}, not waiting in the locker.`);
      }
    }
    const events = (await deps.repos.shipments.events.list(s.id)).length;
    shipmentPlans.push({ shipment: s, items, missingItemIds, events, quotations, notificationIds: await notificationsOf(s.userId, s.id), blockers });
  }

  const itemPlans: ItemPlan[] = [];
  for (const id of itemIds) {
    const item = await deps.repos.items.get(id);
    if (!item) {
      const sr = await deps.repos.shoppingRequests.get(id);
      if (sr) throw new Error(`${id} is shopping request ${sr.requestNumber}, not a locker item. This script deletes locker items (packages) only.`);
      throw new Error(`No locker item with id ${id}.`);
    }
    const blockers: string[] = [];
    if (!DELETABLE_ITEM.includes(item.status)) blockers.push(`status is ${item.status}: it has left the warehouse or been packed.`);
    if (item.shipmentId && !deletedShipmentIds.has(item.shipmentId)) {
      const s = await deps.repos.shipments.get(item.shipmentId);
      if (s && s.status !== 'CANCELLED') blockers.push(`it is in shipment ${s.shipmentNumber} (${s.status}). Add --shipment ${s.shipmentNumber} to delete that too, or remove the item from it first.`);
    }
    const owned = await deps.repos.items.listAllByOwner(item.userId);
    const siblings = item.shoppingRequestId
      ? owned.filter((o) => o.id !== item.id && o.shoppingRequestId === item.shoppingRequestId && (!item.shoppingRequestItemId || o.shoppingRequestItemId === item.shoppingRequestItemId))
      : [];
    const sr = item.shoppingRequestId ? await deps.repos.shoppingRequests.get(item.shoppingRequestId) : undefined;
    itemPlans.push({ item, siblings, requestNumber: sr?.requestNumber, requestStatus: sr?.status, notificationIds: await notificationsOf(item.userId, item.id), blockers });
  }

  // ---- show the plan ------------------------------------------------------------------------------------------------
  for (const p of shipmentPlans) {
    const s = p.shipment;
    out('');
    out(`SHIPMENT ${s.shipmentNumber}  (id ${s.id})  status ${s.status}  customer ${s.userId}  locker ${s.lockerId}  created ${s.createdAt}${s.requestSource ? `  source ${s.requestSource}` : ''}`);
    out(`  to ${[s.destinationAddress.name, s.destinationAddress.city, s.destinationAddress.country].filter(Boolean).join(', ')}  weight ${s.totalWeightGrams ?? '?'} g`);
    out(`  ${p.items.length} item(s) go back to the locker as STORED:`);
    for (const i of p.items) {
      const note = deletedItemIds.has(i.id) ? '  (deleted too, see below)' : i.shipmentId !== s.id ? `  (left as is: now in ${i.shipmentId ?? 'no shipment'})` : '';
      out(`    ${i.id}  ${i.status.padEnd(24)} ${i.productName}${note}`);
    }
    for (const id of p.missingItemIds) out(`    ${id}  (item no longer exists)`);
    out(`  deletes: ${p.events} tracking event(s), the tracking-number lookup, ${p.quotations.length} quotation(s)${p.quotations.length ? ` [${p.quotations.map((q) => `${q.quotationNumber} ${q.status}`).join(', ')}]` : ''}, ${p.notificationIds.length} notification(s)`);
    for (const b of p.blockers) out(`  BLOCKED: ${b}`);
  }
  for (const p of itemPlans) {
    const i = p.item;
    out('');
    out(`LOCKER ITEM ${i.id}  "${i.productName}"  status ${i.status}  source ${i.source}  locker ${i.lockerId}  created ${i.createdAt}`);
    if (i.shoppingRequestId) out(`  Personal Shopper request ${p.requestNumber ?? i.shoppingRequestId}${p.requestStatus ? ` (${p.requestStatus})` : ''}${i.shoppingRequestItemId ? `, line ${i.shoppingRequestItemId}` : ''}`);
    if (i.shipmentId) out(`  in shipment ${i.shipmentId}${deletedShipmentIds.has(i.shipmentId) ? ' (being deleted too)' : ''}`);
    if (p.siblings.length) {
      out(`  other locker item(s) for the same request${i.shoppingRequestItemId ? ' line' : ''} (these stay):`);
      for (const o of p.siblings) out(`    ${o.id}  ${o.status.padEnd(24)} ${o.productName}  created ${o.createdAt}${deletedItemIds.has(o.id) ? '  (ALSO BEING DELETED)' : ''}`);
      if (p.siblings.every((o) => deletedItemIds.has(o.id))) out('  WARNING: every locker item for this request line is being deleted.');
    } else if (i.shoppingRequestId) out('  WARNING: no other locker item exists for this request line, so this is not a duplicate of one.');
    const files = i.photos.length + (i.invoiceKey ? 1 : 0);
    out(`  deletes: the item, ${p.notificationIds.length} notification(s)${files ? `; ${files} uploaded file(s) stay in S3` : ''}`);
    for (const b of p.blockers) out(`  BLOCKED: ${b}`);
  }
  out('');

  const blocked = [...shipmentPlans, ...itemPlans].some((p) => p.blockers.length);
  if (blocked) throw new Error('Nothing was deleted: fix or drop the BLOCKED records above and run again.');
  if (!apply) return out('DRY RUN: nothing was changed. Add --apply to delete the records above.');
  if (!flag('yes')) {
    const answer = (await io.ask(`About to DELETE ${shipmentPlans.length} shipment(s) and ${itemPlans.length} locker item(s) on stage ${io.env.STAGE ?? 'local'}.\nType DELETE to confirm: `)).trim();
    if (answer !== 'DELETE') return out('Not confirmed. Nothing was deleted.');
  }

  // ---- delete ---------------------------------------------------------------------------------------------------------
  for (const p of shipmentPlans) {
    const s = p.shipment;
    for (const i of p.items) {
      if (deletedItemIds.has(i.id) || i.shipmentId !== s.id) continue;
      const fresh = await deps.repos.items.getOrThrow(i.id, 'Item');
      await deps.repos.items.save({ ...fresh, status: 'STORED', shipmentId: undefined });
    }
    for (const q of p.quotations) await deps.repos.quotations.delete(q.id);
    for (const id of p.notificationIds) await deps.repos.notifications.delete(id);
    const events = await deps.repos.shipments.events.deleteAll(s.id);
    await deps.repos.shipments.deleteWithLookup(s);
    await audit(deps, actor, 'shipment.deleted', { type: 'SHIPMENT', id: s.id, userId: s.userId }, { shipment: s, quotations: p.quotations }, {
      reason, itemsReturnedToLocker: p.items.filter((i) => !deletedItemIds.has(i.id) && i.shipmentId === s.id).map((i) => i.id), trackingEvents: events, notifications: p.notificationIds.length,
    });
    out(`DELETED shipment ${s.shipmentNumber}.`);
  }
  for (const p of itemPlans) {
    const i = p.item;
    for (const id of p.notificationIds) await deps.repos.notifications.delete(id);
    await deps.repos.items.delete(i.id);
    await audit(deps, actor, 'locker_item.deleted', { type: 'LOCKER_ITEM', id: i.id, userId: i.userId }, i, { reason, notifications: p.notificationIds.length });
    out(`DELETED locker item ${i.id} ("${i.productName}").`);
    if (p.requestStatus === 'PURCHASED' && i.status === 'EXPECTED') {
      const stillExpected = (await deps.repos.items.listAllByOwner(i.userId)).some((o) => o.shoppingRequestId === i.shoppingRequestId && o.status === 'EXPECTED');
      if (!stillExpected) out(`NOTE: request ${p.requestNumber} is PURCHASED and has no expected packages left; if all have arrived, move it to RECEIVED in Admin → Shopping requests.`);
    }
  }
  out('Done.');
}

async function cli() {
  const out = (line = '') => console.warn(line);
  if (!process.env.TABLE_NAME && !process.argv.includes('--local')) {
    throw new Error('TABLE_NAME is not set, so this would use an empty in-memory table and find nothing. Set STAGE, TABLE_NAME and your AWS credentials (see docs/admin-guide.md), or add --local to use the in-memory table on purpose.');
  }
  const unused = (what: string) => new Proxy({}, { get: () => () => { throw new Error(`${what} is not available in this script`); } });
  // Deleting never uploads or sends, so neither UPLOADS_BUCKET nor EMAIL_FROM is needed.
  const deps = createDeps({ storage: unused('File storage') as FileStorage, email: unused('Email') as EmailSender });
  const ask = async (question: string) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
      return await rl.question(question);
    } finally {
      rl.close();
    }
  };
  await run(deps, process.argv.slice(2), { out, ask, env: process.env });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  cli().catch((err) => {
    console.error(`Error: ${(err as Error).message}`);
    process.exit(1);
  });
}
