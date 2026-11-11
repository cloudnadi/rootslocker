/**
 * Clears test data for named test accounts: locker items, orders (with their payments and refunds), quotations,
 * shopping requests and the shopping list.
 * Never runs in production, and does nothing unless you pass --apply.
 *
 *   npm run test-data:clear -- --user tester@example.com                 # dry run: lists what would be deleted
 *   npm run test-data:clear -- --user tester@example.com --apply         # deletes it
 *
 * Options:
 *   --user <email|userId>   an account to clear (repeat for several). Required: there is no "all accounts" mode.
 *   --only <kind>           clear one kind only: items, orders, quotations, shopping-requests or shopping-list (repeatable; default all)
 *   --include-invoiced      also delete orders that have an issued GST invoice, and the invoice (default: kept)
 *   --apply                 write the changes (default: dry run)
 *
 * Kept and listed: orders with a GST invoice, orders whose shipment is in flight, items inside a shipment.
 * Uploaded photo / invoice files stay in S3 (the app cannot delete them); their count is reported.
 * Uses the API's configuration (STAGE, TABLE_NAME, AWS credentials).
 */
import { createDeps } from '../container';
import type { EmailSender } from '../integrations/email';
import type { FileStorage } from '../integrations/storage';
import { CLEAR_TARGETS, clearTestData, type ClearTarget } from '../services/test-data';

const args = process.argv.slice(2);
const many = (name: string) => args.flatMap((a, i) => (a === `--${name}` && args[i + 1] ? [args[i + 1]!] : []));

async function main() {
  const unused = (what: string) => new Proxy({}, { get: () => () => { throw new Error(`${what} is not available in this script`); } });
  const deps = createDeps({ storage: unused('File storage') as FileStorage, email: unused('Email') as EmailSender });
  const userIds: string[] = [];
  for (const who of many('user')) {
    if (who.includes('@')) {
      const profile = await deps.repos.users.findByEmail(who);
      if (!profile) throw new Error(`No account with e-mail ${who}.`);
      userIds.push(profile.userId);
    } else userIds.push(who);
  }
  const only = many('only') as ClearTarget[];
  for (const o of only) if (!(CLEAR_TARGETS as readonly string[]).includes(o)) throw new Error(`--only takes: ${CLEAR_TARGETS.join(', ')}.`);
  const apply = args.includes('--apply');
  const r = await clearTestData(deps, { userIds, targets: only.length ? only : undefined, includeInvoiced: args.includes('--include-invoiced'), apply });

  const line = (label: string, n: number) => console.warn(`${apply ? 'DELETED' : 'WOULD DELETE'}  ${String(n).padStart(4)}  ${label}`);
  console.warn(`Stage: ${process.env.STAGE ?? 'local'}   Table: ${process.env.TABLE_NAME ?? '(in-memory)'}   Accounts: ${r.users.map((u) => `${u.email} (${u.userId})`).join(', ')}`);
  line('locker items', r.items.length);
  for (const i of r.items) console.warn(`        ${i.lockerId}  ${i.productName}  [${i.status}]`);
  line('orders', r.orders.length);
  for (const o of r.orders) console.warn(`        ${o.orderNumber}  [${o.status}]`);
  line('payments', r.payments.length);
  line('refunds', r.refunds.length);
  line('quotations', r.quotations.length);
  for (const q of r.quotations) console.warn(`        ${q.quotationNumber}`);
  line('shopping requests', r.shoppingRequests.length);
  for (const s of r.shoppingRequests) console.warn(`        ${s.requestNumber}  [${s.status}]`);
  line('shopping list entries', r.shoppingList.length);
  line('invoices', r.invoices.length);
  for (const k of r.itemsKept) console.warn(`KEPT  item ${k.productName}: ${k.reason}`);
  for (const k of r.quotationsKept) console.warn(`KEPT  quotation ${k.quotationNumber}: ${k.reason}`);
  for (const k of r.shoppingRequestsKept) console.warn(`KEPT  shopping request ${k.requestNumber}: ${k.reason}`);
  for (const k of r.ordersKept) console.warn(`KEPT  order ${k.orderNumber}: ${k.reason}`);
  if (r.filesLeftInStorage) console.warn(`${r.filesLeftInStorage} uploaded photo/invoice file(s) of the cleared items remain in S3.`);
  const total = r.items.length + r.orders.length + r.quotations.length + r.shoppingRequests.length + r.shoppingList.length;
  if (!total) console.warn('Nothing found. Check that STAGE and TABLE_NAME point at the environment you mean, and that --user is the account that owns the data (the e-mail it signs in with).');
  console.warn(apply ? 'Done.' : 'Dry run: nothing was changed. Re-run with --apply to delete.');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
