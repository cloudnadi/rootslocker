/**
 * Clears test data for named test accounts: locker items, orders (with their payments and refunds), quotations,
 * shopping requests, the shopping list, gift orders, support tickets and notifications; and signed-out form
 * submissions (contact, quote and hamper requests) sent from named guest e-mails.
 * Never runs in production, and does nothing unless you pass --apply.
 *
 *   npm run test-data:clear -- --user tester@example.com                 # dry run: lists what would be deleted
 *   npm run test-data:clear -- --user tester@example.com --apply         # deletes it
 *
 * Options:
 *   --user <email|userId>   an account to clear (repeat for several). There is no "all accounts" mode.
 *   --guest-email <address> signed-out submissions from this address (repeatable). name+*@domain = that mailbox and all
 *                           its plus-tags. At least one --user or --guest-email is required.
 *   --skip-missing          warn about a --user e-mail with no account (e.g. never verified) instead of stopping
 *   --only <kind>           clear one kind only: items, orders, quotations, shopping-requests, shopping-list, tickets,
 *                           gift-orders or notifications (repeatable; default all)
 *   --include-invoiced      also delete orders that have an issued GST invoice, and the invoice (default: kept)
 *   --apply                 write the changes (default: dry run). Shows the counts first and asks you to type the account e-mail to confirm.
 *   --yes                   skip that question (for scripted runs)
 *
 * Kept and listed: orders with a GST invoice, orders whose shipment is in flight, items inside a shipment, and the
 * quotations, requests and gift orders those kept orders use. The accounts themselves (profile, locker, sign-in) stay.
 * Uploaded photo / invoice files stay in S3 (the app cannot delete them); their count is reported.
 * QA audit preset: scripts/qa-cleanup.sh.
 * Uses the API's configuration (STAGE, TABLE_NAME, AWS credentials).
 */
import { createInterface } from 'node:readline/promises';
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
      if (!profile) {
        if (args.includes('--skip-missing')) { console.warn(`SKIPPED  ${who}: no account (never verified, or already removed).`); continue; }
        throw new Error(`No account with e-mail ${who}. Pass --skip-missing to carry on without it.`);
      }
      userIds.push(profile.userId);
    } else userIds.push(who);
  }
  const guestEmails = many('guest-email');
  if (!userIds.length && !guestEmails.length) throw new Error('Nothing to clear: give --user and/or --guest-email.');
  const only = many('only') as ClearTarget[];
  for (const o of only) if (!(CLEAR_TARGETS as readonly string[]).includes(o)) throw new Error(`--only takes: ${CLEAR_TARGETS.join(', ')}.`);
  const apply = args.includes('--apply');
  const base = { userIds, guestEmails, targets: only.length ? only : undefined, includeInvoiced: args.includes('--include-invoiced') };
  if (apply && !args.includes('--yes')) {
    // Show what is about to go, and make the person type the account(s) before anything is deleted.
    const plan = await clearTestData(deps, base);
    const n = plan.items.length + plan.orders.length + plan.payments.length + plan.refunds.length + plan.quotations.length + plan.shoppingRequests.length + plan.shoppingList.length + plan.invoices.length + plan.tickets.length + plan.giftOrders.length + plan.notifications.length;
    const who = plan.users.map((u) => u.email);
    const guests = guestEmails.length ? ` and guest e-mails ${guestEmails.join(', ')}` : '';
    console.warn(`About to DELETE ${n} records (${plan.items.length} items, ${plan.orders.length} orders, ${plan.payments.length} payments, ${plan.quotations.length} quotations, ${plan.shoppingRequests.length} shopping requests, ${plan.shoppingList.length} shopping-list entries, ${plan.giftOrders.length} gift orders, ${plan.tickets.length} tickets, ${plan.notifications.length} notifications) for ${who.join(', ') || '(no accounts)'}${guests} on stage ${process.env.STAGE ?? 'local'}.`);
    if (!n) { console.warn('Nothing to delete.'); return; }
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    const word = who.length === 1 && !guestEmails.length ? who[0]! : 'DELETE';
    const answer = (await rl.question(`Type ${word} to confirm: `)).trim().toLowerCase();
    rl.close();
    if (answer !== word.toLowerCase()) { console.warn('Not confirmed. Nothing was deleted.'); return; }
  }
  const r = await clearTestData(deps, { ...base, apply });

  const line = (label: string, n: number) => console.warn(`${apply ? 'DELETED' : 'WOULD DELETE'}  ${String(n).padStart(4)}  ${label}`);
  console.warn(`Stage: ${process.env.STAGE ?? 'local'}   Table: ${process.env.TABLE_NAME ?? '(in-memory)'}   Accounts: ${r.users.map((u) => `${u.email} (${u.userId})`).join(', ') || '(none)'}${guestEmails.length ? `   Guest e-mails: ${guestEmails.join(', ')}` : ''}`);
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
  line('gift orders', r.giftOrders.length);
  for (const g of r.giftOrders) console.warn(`        ${g.giftOrderNumber}  [${g.status}]`);
  line('support tickets', r.tickets.length);
  for (const t of r.tickets) console.warn(`        ${t.ticketNumber}  ${t.from}  ${t.subject}`);
  if (apply) console.warn(`         (${r.ticketMessages} ticket messages deleted with them)`);
  line('notifications', r.notifications.length);
  for (const k of r.itemsKept) console.warn(`KEPT  item ${k.productName}: ${k.reason}`);
  for (const k of r.quotationsKept) console.warn(`KEPT  quotation ${k.quotationNumber}: ${k.reason}`);
  for (const k of r.shoppingRequestsKept) console.warn(`KEPT  shopping request ${k.requestNumber}: ${k.reason}`);
  for (const k of r.ordersKept) console.warn(`KEPT  order ${k.orderNumber}: ${k.reason}`);
  for (const k of r.giftOrdersKept) console.warn(`KEPT  gift order ${k.giftOrderNumber}: ${k.reason}`);
  if (r.filesLeftInStorage) console.warn(`${r.filesLeftInStorage} uploaded photo/invoice file(s) of the cleared items remain in S3.`);
  const total = r.items.length + r.orders.length + r.quotations.length + r.shoppingRequests.length + r.shoppingList.length + r.tickets.length + r.giftOrders.length + r.notifications.length;
  if (!total) console.warn('Nothing found. Check that STAGE and TABLE_NAME point at the environment you mean, and that --user is the account that owns the data (the e-mail it signs in with).');
  console.warn(apply ? 'Done.' : 'Dry run: nothing was changed. Re-run with --apply to delete.');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
