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
import type { Shipment } from '@rootslocker/shared';
import { createDeps } from '../container';
import type { EmailSender } from '../integrations/email';
import type { FileStorage } from '../integrations/storage';
import type { AdminActor, Deps } from '../services/context';
import { applyDeletion, planDeletion } from '../services/record-deletion';

export interface DeleteIo {
  out: (line?: string) => void;
  ask: (question: string) => Promise<string>;
  env: Record<string, string | undefined>;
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

  const shipments: Shipment[] = [];
  for (const no of shipmentNumbers) {
    const s = await deps.repos.shipments.findByNumber(no);
    if (!s) throw new Error(`No shipment ${no}. If it exists, this script is not connected to your real table (check STAGE and TABLE_NAME).`);
    shipments.push(s);
  }
  const plan = await planDeletion(deps, { shipments, itemIds });
  const deletedItemIds = new Set(itemIds);
  const deletedShipmentIds = new Set(shipments.map((s) => s.id));

  for (const p of plan.shipments) {
    const s = p.shipment;
    out('');
    out(`SHIPMENT ${s.shipmentNumber}  (id ${s.id})  status ${s.status}  customer ${s.userId}  locker ${s.lockerId}  created ${s.createdAt}${s.requestSource ? `  source ${s.requestSource}` : ''}`);
    out(`  to ${[s.destinationAddress.name, s.destinationAddress.city, s.destinationAddress.country].filter(Boolean).join(', ')}  weight ${s.totalWeightGrams ?? '?'} g`);
    out(`  ${p.items.filter((i) => i.returnsToLocker).length} item(s) go back to the locker as STORED:`);
    for (const i of p.items) {
      const note = deletedItemIds.has(i.id) ? '  (deleted too, see below)' : !i.returnsToLocker ? `  (left as is: now in ${i.shipmentId ?? 'no shipment'})` : '';
      out(`    ${i.id}  ${i.status.padEnd(24)} ${i.productName}${note}`);
    }
    for (const id of p.missingItemIds) out(`    ${id}  (item no longer exists)`);
    out(`  deletes: ${p.trackingEvents} tracking event(s), the tracking-number lookup, ${p.quotations.length} quotation(s)${p.quotations.length ? ` [${p.quotations.map((q) => `${q.quotationNumber} ${q.status}`).join(', ')}]` : ''}, ${p.notificationIds.length} notification(s)`);
    for (const b of p.blockers) out(`  BLOCKED: ${b}`);
  }
  for (const p of plan.items) {
    const i = p.item;
    out('');
    out(`LOCKER ITEM ${i.id}  "${i.productName}"  status ${i.status}  source ${i.source}  locker ${i.lockerId}  created ${i.createdAt}`);
    if (i.shoppingRequestId) out(`  Personal Shopper request ${p.requestNumber ?? i.shoppingRequestId}${p.requestStatus ? ` (${p.requestStatus})` : ''}${i.shoppingRequestItemId ? `, line ${i.shoppingRequestItemId}` : ''}`);
    if (i.shipmentId) out(`  in shipment ${i.shipmentId}${deletedShipmentIds.has(i.shipmentId) ? ' (being deleted too)' : ''}`);
    if (p.siblings.length) {
      out(`  other locker item(s) for the same request${i.shoppingRequestItemId ? ' line' : ''} (these stay):`);
      for (const o of p.siblings) out(`    ${o.id}  ${o.status.padEnd(24)} ${o.productName}  created ${o.createdAt}${deletedItemIds.has(o.id) ? '  (ALSO BEING DELETED)' : ''}`);
    }
    for (const w of p.warnings) out(`  WARNING: ${w}`);
    out(`  deletes: the item, ${p.notificationIds.length} notification(s)${p.filesLeftInStorage ? `; ${p.filesLeftInStorage} uploaded file(s) stay in S3` : ''}`);
    for (const b of p.blockers) out(`  BLOCKED: ${b}`);
  }
  out('');

  if (plan.blocked) throw new Error('Nothing was deleted: fix or drop the BLOCKED records above and run again.');
  if (!apply) return out('DRY RUN: nothing was changed. Add --apply to delete the records above.');
  if (!flag('yes')) {
    const answer = (await io.ask(`About to DELETE ${plan.shipments.length} shipment(s) and ${plan.items.length} locker item(s) on stage ${io.env.STAGE ?? 'local'}.\nType DELETE to confirm: `)).trim();
    if (answer !== 'DELETE') return out('Not confirmed. Nothing was deleted.');
  }
  const notes = await applyDeletion(deps, plan, actor, reason);
  for (const p of plan.shipments) out(`DELETED shipment ${p.shipment.shipmentNumber}.`);
  for (const p of plan.items) out(`DELETED locker item ${p.item.id} ("${p.item.productName}").`);
  for (const n of notes) out(`NOTE: ${n}`);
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
