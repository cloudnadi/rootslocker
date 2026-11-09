/**
 * Fills carrier, service level, delivery estimate and package dimensions on shipments that are
 * already paid (or further along) but show "—" for them, from the quotation the customer accepted.
 *
 *   npm run shipments:backfill-terms            # dry run
 *   npm run shipments:backfill-terms -- --apply # writes the changes
 *
 * Idempotent; never overwrites a value that is already set. Uses the API's configuration
 * (STAGE, TABLE_NAME, AWS credentials).
 */
import { SHIPMENT_STATUSES } from '@rootslocker/shared';
import { createDeps } from '../container';
import type { EmailSender } from '../integrations/email';
import type { FileStorage } from '../integrations/storage';
import { resolveShipmentTerms, termsToShipmentChanges } from '../services/shipment-terms';

const apply = process.argv.includes('--apply');
const PAID_INDEX = SHIPMENT_STATUSES.indexOf('PAID');

async function main() {
  const unused = (what: string) => new Proxy({}, { get: () => () => { throw new Error(`${what} is not available in this script`); } });
  const deps = createDeps({ storage: unused('File storage') as FileStorage, email: unused('Email') as EmailSender });
  const config = await deps.repos.config.get();
  const counts = { checked: 0, updated: 0, stillMissing: 0 };
  let cursor: string | undefined;
  do {
    const page = await deps.repos.shipments.listAll({ limit: 100, cursor });
    for (const s of page.items) {
      const idx = SHIPMENT_STATUSES.indexOf(s.status);
      if (idx < PAID_INDEX || s.status === 'CANCELLED') continue;
      counts.checked++;
      const quotations = (await deps.repos.quotations.listAllByOwner(s.userId)).filter((q) => q.subjectType === 'SHIPMENT' && q.subjectId === s.id);
      const accepted = quotations.filter((q) => q.status === 'APPROVED').sort((a, b) => (b.approvedAt ?? '').localeCompare(a.approvedAt ?? ''))[0];
      const terms = await resolveShipmentTerms(deps, s, accepted?.shipmentTerms, config);
      const changes = termsToShipmentChanges(s, terms);
      const missing = !(terms.carrierCode && terms.serviceLevel && terms.estimatedDeliveryDays);
      if (missing) counts.stillMissing++;
      const needed = Object.keys(changes).some((k) => JSON.stringify((s as unknown as Record<string, unknown>)[k]) !== JSON.stringify((changes as Record<string, unknown>)[k]));
      if (!needed) continue;
      counts.updated++;
      console.warn(`${s.shipmentNumber}: ${JSON.stringify(changes)}`);
      if (apply) await deps.repos.shipments.save({ ...s, ...changes });
    }
    cursor = page.nextCursor;
  } while (cursor);
  console.warn(`${apply ? 'Updated' : 'Would update'}: ${JSON.stringify(counts)}`);
  if (!apply) console.warn('Dry run. Re-run with --apply to write the changes.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
