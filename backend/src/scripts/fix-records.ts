/**
 * Corrects a weight or a shop bill that staff recorded wrongly, with the same checks and audit trail as the admin
 * screens, plus the cases the screens refuse. Shows the current values; changes nothing unless you pass --apply.
 *
 *   npm run records:fix -- --by you@rootslocker.com --locker ROOTS-001234                           # list the locker's items, with their ids and weights
 *   npm run records:fix -- --by you@rootslocker.com --item <locker item id>                          # show the item's weight
 *   npm run records:fix -- --by you@rootslocker.com --item <id> --weight-grams 1250 --reason "…"      # dry run
 *   npm run records:fix -- --by you@rootslocker.com --item <id> --weight-grams 1250 --reason "…" --apply
 *   npm run records:fix -- --by you@rootslocker.com --shipment SHP-ABC123 --packed-weight-grams 4200 --reason "…" --apply
 *   npm run records:fix -- --by you@rootslocker.com --request SR-ABC123 --bill-inr 8450.50 --reason "…" --apply
 *   npm run records:fix -- --by you@rootslocker.com --request SR-ABC123                                 # show the lines, notes and purchases
 *   npm run records:fix -- --by you@rootslocker.com --request SR-ABC123 --line 1 --notes-file notes.txt --reason "…" --apply
 *   npm run records:fix -- --by you@rootslocker.com --request SR-ABC123 --line 1 --supplier "BigBasket" --supplier-ref BB-1 --unit-price-inr 4985 --reason "…" --apply
 *
 * What each option fixes:
 *   --locker ROOTS-…                lists a locker's items (id, name, status, weight): use it to find the --item id.
 *   --item <id>                     a locker item's weight (--weight-grams). The id is in the item page's address (?id=…).
 *                                   A shipment already made from the item keeps the weight it was made with: fix that
 *                                   with --shipment.
 *   --shipment <number>             a shipment's total and/or packed weight (--total-weight-grams, --packed-weight-grams).
 *                                   The packed weight is the one billed. Only before the customer has been asked to pay
 *                                   (a quotation already sent or paid cannot change underneath them).
 *   --request <SR-… or id>          the total of the shop bills (--bill-inr, in rupees, GST included). Replaces the amount
 *                                   recorded under "Purchase & shop bill". Not once the difference is on an approved
 *                                   shipping quotation: fix that one with a manual credit adjustment.
 *   --request SR-… --line N         a line's notes and/or purchase (line numbers are listed when you run with --request alone):
 *                                   --notes "<text>" or --notes-file <path> (an empty text clears them), and/or
 *                                   --supplier "<name>" --unit-price-inr <rupees> [--supplier-ref <ref>].
 *   --customer-approved             with --bill-inr: the customer approved a bill above the allowed difference.
 *   --by <email>                    who is doing this, recorded in the audit log (required)
 *   --reason <text>                 why (required with a change; kept in the audit log)
 *   --apply                         make the change (default: dry run). Asks you to type the id/number to confirm.
 *   --yes                           skip that question
 *
 * Uses the API's configuration: STAGE, TABLE_NAME and AWS credentials (copy them from the admin API function, see
 * docs/admin-guide.md). Without TABLE_NAME it would use an empty in-memory table, so it stops instead (--local to
 * run against that on purpose). Run against staging first.
 */
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { purchaseEntriesOf, type ShoppingRequest } from '@rootslocker/shared';
import { createDeps } from '../container';
import { LOCKER_ID_PATTERN } from '../lib/ids';
import type { FileStorage } from '../integrations/storage';
import { audit } from '../services/audit';
import type { AdminActor, Deps } from '../services/context';
import { adminUpdateItem } from '../services/locker';
import { adminUpdateRequest, recordActualPrice } from '../services/shopping';

export interface FixIo {
  out: (line?: string) => void;
  ask: (question: string) => Promise<string>;
  env: Record<string, string | undefined>;
}

const inr = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const kg = (g?: number) => (g === undefined ? 'not recorded' : `${g} g (${(g / 1000).toFixed(2)} kg)`);
/** Shipments whose price has not been put to the customer yet: the weight can still be corrected safely. */
const WEIGHT_EDITABLE = ['CONSOLIDATION_REQUESTED', 'PREPARING', 'QUOTATION_PENDING'];

export async function run(deps: Deps, args: string[], io: FixIo) {
  const opt = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 && args[i + 1] && !args[i + 1]!.startsWith('--') ? args[i + 1] : undefined;
  };
  const optAll = (name: string) => args.flatMap((a, i) => (a === `--${name}` && args[i + 1] && !args[i + 1]!.startsWith('--') ? [args[i + 1]!] : []));
  const flag = (name: string) => args.includes(`--${name}`);
  const num = (name: string, integer = true) => {
    const v = opt(name);
    if (v === undefined) return undefined;
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0 || (integer && !Number.isInteger(n))) throw new Error(`--${name} must be a positive ${integer ? 'whole ' : ''}number.`);
    return n;
  };
  const out = io.out;
  const by = opt('by');
  if (!by?.includes('@')) throw new Error('Pass --by <your staff e-mail>: it is recorded in the audit log.');
  const apply = flag('apply');
  const reason = opt('reason')?.trim();
  const actor: AdminActor = { type: 'ADMIN', id: `script:records-fix:${by}`, email: by };
  // A locker ID (ROOTS-…) is not an item id: list that locker's items so the right id can be picked.
  const lockerRef = opt('locker') ?? (LOCKER_ID_PATTERN.test(opt('item')?.toUpperCase() ?? '') ? opt('item') : undefined);
  const targets = [lockerRef, !LOCKER_ID_PATTERN.test(opt('item')?.toUpperCase() ?? '') ? opt('item') : undefined, opt('shipment'), opt('request')].filter(Boolean);
  if (targets.length !== 1) throw new Error('Choose one thing: --locker ROOTS-…, --item <id>, --shipment <number> or --request <SR-…>.');
  out(`Stage: ${io.env.STAGE ?? 'local'}   Table: ${io.env.TABLE_NAME ?? '(in-memory)'}`);

  const confirm = async (key: string, what: string) => {
    if (!apply) { out(`DRY RUN: would ${what}.\nAdd --apply to do it.`); return false; }
    if (!flag('yes')) {
      const answer = (await io.ask(`About to ${what} on stage ${io.env.STAGE ?? 'local'}.\nType ${key} to confirm: `)).trim().toUpperCase();
      if (answer !== key.toUpperCase()) { out('Not confirmed. Nothing was changed.'); return false; }
    }
    return true;
  };

  // ---- the items in a locker -----------------------------------------------------------------------------------------
  if (lockerRef) {
    const locker = await deps.repos.lockers.get(lockerRef.toUpperCase());
    if (!locker) throw new Error(`No locker ${lockerRef.toUpperCase()}. If it exists, this script is not connected to your real table (check STAGE and TABLE_NAME).`);
    const items = (await deps.repos.items.listAllByOwner(locker.userId)).filter((i) => i.lockerId === locker.lockerId);
    out(`Locker ${locker.lockerId}: ${items.length} item(s)`);
    for (const i of items) out(`  ${i.id}  ${i.status.padEnd(20)} ${kg(i.weightGrams).padEnd(18)} ${i.productName}${i.shipmentId ? `  (shipment ${i.shipmentId})` : ''}`);
    return out('\nFix one with --item <id above> --weight-grams <grams> --reason "…" (add --apply to make the change).');
  }

  // ---- a locker item's weight -------------------------------------------------------------------------------------
  const itemId = opt('item');
  if (itemId) {
    const item = await deps.repos.items.get(itemId);
    if (!item) throw new Error(`No locker item with id ${itemId}.`);
    out(`Item ${item.id}: "${item.productName}" · ${item.status} · locker ${item.lockerId} · weight ${kg(item.weightGrams)}${item.shipmentId ? ` · in shipment ${item.shipmentId}` : ''}`);
    const grams = num('weight-grams');
    if (grams === undefined) return out('Pass --weight-grams <grams> --reason "…" to correct it.');
    if (!reason) throw new Error('A change needs --reason "<why>" (kept in the audit log).');
    if (grams > 100_000) throw new Error('A weight above 100 kg is not allowed.');
    if (['SHIPPED', 'ARCHIVED'].includes(item.status)) throw new Error(`The item is ${item.status}: its weight is part of a shipment already sent.`);
    if (!(await confirm(item.id, `change the weight of "${item.productName}" from ${kg(item.weightGrams)} to ${kg(grams)} (reason: ${reason})`))) return;
    await adminUpdateItem(deps, item.id, { expectedVersion: item.version, weightGrams: grams }, actor);
    out(`DONE: weight is now ${kg(grams)}.`);
    if (item.shipmentId) out(`NOTE: the item is in shipment ${item.shipmentId}, which keeps the weight it was made with. Correct it with --shipment if it is still before payment.`);
    return;
  }

  // ---- a shipment's weight ----------------------------------------------------------------------------------------
  const shipmentNo = opt('shipment');
  if (shipmentNo) {
    const s = await deps.repos.shipments.findByNumber(shipmentNo);
    if (!s) throw new Error(`No shipment ${shipmentNo}.`);
    out(`Shipment ${s.shipmentNumber}: ${s.status} · total weight ${kg(s.totalWeightGrams)} · packed weight ${kg(s.packedWeightGrams)}`);
    const total = num('total-weight-grams');
    const packed = num('packed-weight-grams');
    if (total === undefined && packed === undefined) return out('Pass --total-weight-grams and/or --packed-weight-grams, with --reason "…", to correct it.');
    if (!reason) throw new Error('A change needs --reason "<why>" (kept in the audit log).');
    if (!WEIGHT_EDITABLE.includes(s.status)) {
      throw new Error(`The shipment is ${s.status}: the customer has been asked to pay or has paid on its current weight. Reopen or cancel it first (Admin → Shipments), or credit the customer.`);
    }
    const next = { ...s, ...(total !== undefined ? { totalWeightGrams: total } : {}), ...(packed !== undefined ? { packedWeightGrams: packed } : {}) };
    const what = `change shipment ${s.shipmentNumber} to total ${kg(next.totalWeightGrams)} and packed ${kg(next.packedWeightGrams)} (reason: ${reason})`;
    if (!(await confirm(s.shipmentNumber, what))) return;
    const saved = await deps.repos.shipments.save(next);
    await audit(deps, actor, 'shipment.weight_corrected', { type: 'SHIPMENT', id: s.id, userId: s.userId }, { totalWeightGrams: s.totalWeightGrams, packedWeightGrams: s.packedWeightGrams }, { totalWeightGrams: saved.totalWeightGrams, packedWeightGrams: saved.packedWeightGrams, reason });
    out('DONE: weight corrected. If a quotation was already drafted from the old weight, build it again (Admin → Quotations).');
    return;
  }

  // ---- the shop bill on a shopping request --------------------------------------------------------------------------
  const ref = opt('request')!;
  const r = await findRequest(deps, ref);
  if (!r) throw new Error(`No shopping request ${ref}.`);
  const a = r.priceAdjustment;
  r.items.forEach((it, n) => {
    const entries = purchaseEntriesOf(it);
    out(`  line ${n + 1}: ${it.productName} · qty ${it.quantity} · purchase ${entries.length ? entries.map((e) => `${e.supplier}${e.supplierOrderRef ? ` (${e.supplierOrderRef})` : ''} ${inr(e.amount.amount)}`).join(' + ') : 'not recorded'}`);
    out(`          notes: ${it.notes ? `${it.notes.slice(0, 120)}${it.notes.length > 120 ? '…' : ''}` : '(none)'}`);
  });
  out(`Request ${r.requestNumber}: ${r.status} · shop bill ${a ? `${inr(a.actualProductInr)} (quoted ${inr(a.quotedProductInr)}, difference ${a.differenceInr >= 0 ? '+' : '−'}${inr(Math.abs(a.differenceInr))}${a.appliedQuotationId ? ', ALREADY on an approved shipping quotation' : ''})` : 'not recorded'}`);
  // A line's notes or purchase (supplier, reference, unit price), picked by its line number above.
  const lineNo = num('line');
  const notesFile = opt('notes-file');
  const newNotes = notesFile ? (await readFile(notesFile, 'utf8')).trim() : opt('notes');
  const supplier = opt('supplier');
  const unitRupees = num('unit-price-inr', false);
  // Several suppliers on one line: --purchase "Supplier|reference|total ₹" once per supplier (replaces the line's purchases).
  const multi = optAll('purchase').map((spec) => {
    const [name, supplierRef, rupeesText] = spec.split('|').map((x) => x.trim());
    const rupees = Number(rupeesText);
    if (!name || !rupeesText || !Number.isFinite(rupees) || rupees < 0) throw new Error(`--purchase "${spec}" must look like "Supplier|reference|total rupees" (the reference may be empty).`);
    return { supplier: name, supplierOrderRef: supplierRef || undefined, amount: { amount: Math.round(rupees * 100), currency: 'INR' as const } };
  });
  const single = supplier !== undefined || unitRupees !== undefined;
  if (lineNo !== undefined || newNotes !== undefined || single || multi.length) {
    if (lineNo === undefined) throw new Error('Pass --line <number> (shown above) with --notes / --notes-file, --purchase, or --supplier and --unit-price-inr.');
    const item = r.items[lineNo - 1];
    if (!item) throw new Error(`The request has no line ${lineNo}.`);
    if (newNotes === undefined && !single && !multi.length) return out('Add --notes "<text>" (or --notes-file <path>), and/or --purchase "Supplier|ref|total ₹" (once per supplier), or --supplier "<name>" --unit-price-inr <rupees> [--supplier-ref <ref>].');
    if (!reason) throw new Error('A change needs --reason "<why>" (kept in the audit log).');
    if (single && multi.length) throw new Error('Use either --purchase (one or more suppliers) or --supplier/--unit-price-inr, not both.');
    const existing = purchaseEntriesOf(item);
    let entries = multi;
    if (single) {
      if (existing.length > 1) throw new Error(`Line ${lineNo} has ${existing.length} suppliers; give them all again with --purchase "Supplier|ref|total ₹".`);
      if (!supplier && !existing[0]) throw new Error('A purchase line needs --supplier.');
      if (unitRupees === undefined && !existing[0]) throw new Error('A purchase line needs --unit-price-inr.');
      entries = [{ supplier: supplier ?? existing[0]!.supplier, supplierOrderRef: opt('supplier-ref') ?? existing[0]?.supplierOrderRef, amount: { amount: unitRupees !== undefined ? Math.round(unitRupees * 100 * item.quantity) : existing[0]!.amount.amount, currency: 'INR' as const } }];
    }
    const body = {
      expectedVersion: r.version,
      ...(newNotes !== undefined ? { itemNotes: [{ itemId: item.id, notes: newNotes }] } : {}),
      ...(entries.length ? { purchaseEntries: [{ itemId: item.id, entries }] } : {}),
    };
    const parts = [
      ...(newNotes !== undefined ? [`replace the notes of line ${lineNo} (${newNotes.length} characters)`] : []),
      ...(entries.length ? [`set its purchases to ${entries.map((e) => `${e.supplier}${e.supplierOrderRef ? ` (${e.supplierOrderRef})` : ''} ${inr(e.amount.amount)}`).join(' + ')} = ${inr(entries.reduce((n, e) => n + e.amount.amount, 0))}`] : []),
    ];
    if (!(await confirm(r.requestNumber, `on ${r.requestNumber}: ${parts.join(' and ')} (reason: ${reason})`))) return;
    await adminUpdateRequest(deps, r.id, body, actor, { allowClosedNotes: true });
    await audit(deps, actor, 'shopping_request.line_corrected', { type: 'SHOPPING_REQUEST', id: r.id, userId: r.userId }, undefined, { line: lineNo, reason });
    return out(`DONE: line ${lineNo} corrected.`);
  }

  const rupees = num('bill-inr', false);
  if (rupees === undefined) return out('Pass --bill-inr <rupees, GST included> --reason "…" to correct it.');
  if (!reason) throw new Error('A change needs --reason "<why>" (kept in the audit log).');
  if (a?.appliedQuotationId) throw new Error('The difference is already on an approved shipping quotation the customer may have paid. Do not change it here: add a manual credit adjustment (Admin → customer → Rewards) or refund the difference.');
  const paise = Math.round(rupees * 100);
  if (!(await confirm(r.requestNumber, `set the shop bill of ${r.requestNumber} to ${inr(paise)}${a ? ` (was ${inr(a.actualProductInr)})` : ''} (reason: ${reason})`))) return;
  const saved = await recordActualPrice(deps, r.id, { actualProductInr: paise, ...(flag('customer-approved') ? { customerApprovedOverage: true } : {}) }, actor);
  await audit(deps, actor, 'shopping_request.actual_price.corrected', { type: 'SHOPPING_REQUEST', id: r.id, userId: r.userId }, undefined, { reason });
  const d = saved.priceAdjustment!.differenceInr;
  out(`DONE: shop bill is ${inr(paise)}; difference from the quote ${d >= 0 ? '+' : '−'}${inr(Math.abs(d))}, billed on the customer's next shipping quotation for these items.`);
}

async function findRequest(deps: Deps, ref: string): Promise<ShoppingRequest | undefined> {
  const byId = await deps.repos.shoppingRequests.get(ref);
  if (byId) return byId;
  let cursor: string | undefined;
  do {
    const page = await deps.repos.shoppingRequests.listAll({ limit: 200, cursor });
    const hit = page.items.find((x) => x.requestNumber.toUpperCase() === ref.toUpperCase());
    if (hit) return hit;
    cursor = page.nextCursor;
  } while (cursor);
  return undefined;
}

async function cli() {
  const out = (line = '') => console.warn(line);
  if (!process.env.TABLE_NAME && !process.argv.includes('--local')) {
    throw new Error('TABLE_NAME is not set, so this would use an empty in-memory table and find nothing. Set STAGE, TABLE_NAME and your AWS credentials (copy them from the admin API Lambda, see docs/admin-guide.md), or add --local to use the in-memory table on purpose.');
  }
  const unused = (what: string) => new Proxy({}, { get: () => () => { throw new Error(`${what} is not available in this script`); } });
  const deps = createDeps({ storage: unused('File storage') as FileStorage });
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
