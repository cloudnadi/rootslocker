/**
 * Writes the shipment-number lookup records that the public tracking page (/track/) uses, for shipments created
 * before those records existed. New shipments get theirs when they are created.
 *
 *   npm run shipments:backfill-number-lookups            # dry run
 *   npm run shipments:backfill-number-lookups -- --apply # writes the lookups
 *
 * Idempotent: writing a lookup that is already there changes nothing. Uses the API's configuration
 * (STAGE, TABLE_NAME, AWS credentials).
 */
import { createDeps } from '../container';
import type { EmailSender } from '../integrations/email';
import type { FileStorage } from '../integrations/storage';

const apply = process.argv.includes('--apply');

async function main() {
  const unused = (what: string) => new Proxy({}, { get: () => () => { throw new Error(`${what} is not available in this script`); } });
  const deps = createDeps({ storage: unused('File storage') as FileStorage, email: unused('Email') as EmailSender });
  const counts = { checked: 0, missing: 0 };
  let cursor: string | undefined;
  do {
    const page = await deps.repos.shipments.listAll({ limit: 100, cursor });
    for (const s of page.items) {
      counts.checked++;
      if ((await deps.repos.shipments.findByNumber(s.shipmentNumber))?.id === s.id) continue;
      counts.missing++;
      console.warn(`${s.shipmentNumber}: lookup ${apply ? 'written' : 'missing'}`);
      if (apply) await deps.repos.shipments.putNumberLookup(s);
    }
    cursor = page.nextCursor;
  } while (cursor);
  console.warn(`${apply ? 'Wrote' : 'Would write'} ${counts.missing} of ${counts.checked} lookups.`);
  if (!apply) console.warn('Dry run. Re-run with --apply to write the lookups.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
