/**
 * Clears test locker items and test orders (with their payments, refunds and quotations) for named test accounts.
 * Never runs in production, and does nothing unless you pass --apply.
 *
 *   npm run test-data:clear -- --user tester@example.com                 # dry run: lists what would be deleted
 *   npm run test-data:clear -- --user tester@example.com --apply         # deletes it
 *
 * Options:
 *   --user <email|userId>   an account to clear (repeat for several). Required: there is no "all accounts" mode.
 *   --only items|orders     clear just one of the two (default both)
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
import { clearTestData, type ClearTarget } from '../services/test-data';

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
  const only = many('only')[0] as ClearTarget | undefined;
  if (only && only !== 'items' && only !== 'orders') throw new Error('--only takes items or orders.');
  const apply = args.includes('--apply');
  const r = await clearTestData(deps, { userIds, targets: only ? [only] : undefined, includeInvoiced: args.includes('--include-invoiced'), apply });

  const line = (label: string, n: number) => console.warn(`${apply ? 'DELETED' : 'WOULD DELETE'}  ${String(n).padStart(4)}  ${label}`);
  console.warn(`Stage: ${process.env.STAGE ?? 'local'}   Accounts: ${r.users.map((u) => u.email).join(', ')}`);
  line('locker items', r.items.length);
  for (const i of r.items) console.warn(`        ${i.lockerId}  ${i.productName}  [${i.status}]`);
  line('orders', r.orders.length);
  for (const o of r.orders) console.warn(`        ${o.orderNumber}  [${o.status}]`);
  line('payments', r.payments.length);
  line('refunds', r.refunds.length);
  line('quotations', r.quotations.length);
  line('invoices', r.invoices.length);
  for (const k of r.itemsKept) console.warn(`KEPT  item ${k.productName}: ${k.reason}`);
  for (const k of r.ordersKept) console.warn(`KEPT  order ${k.orderNumber}: ${k.reason}`);
  if (r.filesLeftInStorage) console.warn(`${r.filesLeftInStorage} uploaded photo/invoice file(s) of the cleared items remain in S3.`);
  console.warn(apply ? 'Done.' : 'Dry run: nothing was changed. Re-run with --apply to delete.');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
