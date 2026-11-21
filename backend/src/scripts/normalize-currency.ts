/**
 * Bills everything in INR (the rule): rewrites records created while customers were quoted in their
 * own currency (e.g. JP¥5,698) so they show the INR amount that is actually the base price.
 *
 *   npm run currency:normalize            # dry run: lists what would change
 *   npm run currency:normalize -- --apply # writes the changes
 *
 * Quotations, orders, payments and invoices keep their INR base amount (`totalBase`,
 * `baseAmountInr`); only the display currency, amount and rate are reset. A payment's refunded
 * amount is scaled by the same ratio. Uses the API's configuration (STAGE, TABLE_NAME, AWS credentials).
 */
import { createDeps } from '../container';
import type { EmailSender } from '../integrations/email';
import type { FileStorage } from '../integrations/storage';

const apply = process.argv.includes('--apply');

async function* all<T>(list: (o: { limit: number; cursor?: string }) => Promise<{ items: T[]; nextCursor?: string }>) {
  let cursor: string | undefined;
  do {
    const page = await list({ limit: 100, cursor });
    yield* page.items;
    cursor = page.nextCursor;
  } while (cursor);
}

async function main() {
  // This script only touches the database: it needs no uploads bucket or sender address.
  const unused = (what: string) => new Proxy({}, { get: () => () => { throw new Error(`${what} is not available in this script`); } });
  const deps = createDeps({ storage: unused('File storage') as FileStorage, email: unused('Email') as EmailSender });
  const counts = { quotations: 0, orders: 0, payments: 0, invoices: 0 };

  for await (const q of all((o) => deps.repos.quotations.listAll(o))) {
    if (q.displayCurrency === 'INR' && q.exchangeRate === 1 && q.totalDisplay === q.totalBase) continue;
    counts.quotations++;
    if (apply) await deps.repos.quotations.save({ ...q, displayCurrency: 'INR', exchangeRate: 1, totalDisplay: q.totalBase });
  }

  const orders = new Map<string, { base: number; scale: number }>();
  for await (const o of all((p) => deps.repos.orders.listAll(p))) {
    if (o.amount.currency === 'INR' && o.exchangeRate === 1) continue;
    counts.orders++;
    orders.set(o.id, { base: o.baseAmountInr, scale: o.amount.amount > 0 ? o.baseAmountInr / o.amount.amount : 1 });
    if (apply) await deps.repos.orders.save({ ...o, amount: { amount: o.baseAmountInr, currency: 'INR' }, exchangeRate: 1 });
  }

  for await (const p of all((o) => deps.repos.payments.listAll(o))) {
    if (p.amount.currency === 'INR') continue;
    const o = orders.get(p.orderId) ?? (await deps.repos.orders.get(p.orderId).then((x) => x && { base: x.baseAmountInr, scale: x.amount.amount > 0 ? x.baseAmountInr / x.amount.amount : 1 }));
    if (!o) continue;
    counts.payments++;
    if (apply) await deps.repos.payments.save({ ...p, amount: { amount: o.base, currency: 'INR' }, refundedAmount: Math.round(p.refundedAmount * o.scale) });
  }

  for await (const inv of all((o) => deps.repos.invoices.listAll(o))) {
    if (inv.charged.currency === 'INR') continue;
    counts.invoices++;
    if (apply) await deps.repos.invoices.save({ ...inv, charged: { amount: inv.totals.total, currency: 'INR' }, exchangeRate: 1 });
  }

  console.warn(`${apply ? 'Updated' : 'Would update'}: ${JSON.stringify(counts)}`);
  if (!apply) console.warn('Dry run. Re-run with --apply to write the changes.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
