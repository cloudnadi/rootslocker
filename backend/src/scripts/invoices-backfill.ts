/**
 * Issues the GST invoice for every paid payment that has none (for example the payments made before the GST
 * settings were completed).
 *
 *   npm run invoices:backfill            # dry run: lists the payments that would get an invoice
 *   npm run invoices:backfill -- --apply # issues them (numbers continue the normal sequence)
 *
 * Needs the GSTIN and state code to be saved in Admin → Configuration → GST first; otherwise it only reports.
 * Uses the API's configuration (STAGE, TABLE_NAME, AWS credentials).
 */
import { createDeps } from '../container';
import type { EmailSender } from '../integrations/email';
import type { FileStorage } from '../integrations/storage';
import { retryPendingInvoices } from '../services/invoices';

const apply = process.argv.includes('--apply');

async function main() {
  const unused = (what: string) => new Proxy({}, { get: () => () => { throw new Error(`${what} is not available in this script`); } });
  const deps = createDeps({ storage: unused('File storage') as FileStorage, email: unused('Email') as EmailSender });
  const r = await retryPendingInvoices(deps, { apply });
  console.warn(`GST settings complete: ${r.ready ? 'yes' : 'NO — invoices cannot be issued until they are saved in Admin → Configuration → GST'}`);
  console.warn(`Payments without an invoice: ${r.pending.length}`);
  for (const id of r.pending) console.warn(`  ${id}${r.issued.includes(id) ? '  → issued' : apply ? '  → not issued' : r.ready ? '  → would be issued' : ''}`);
  for (const f of r.failed) console.warn(`  FAILED ${f.paymentId}: ${f.reason}`);
  console.warn(apply ? `Issued ${r.issued.length}.` : 'Dry run. Re-run with --apply to issue them.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
