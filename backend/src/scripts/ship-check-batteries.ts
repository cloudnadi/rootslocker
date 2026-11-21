/**
 * Splits "Electronics with lithium batteries, power banks" into two categories in an existing database:
 * devices with a built-in battery (allowed with limits) and power banks / loose batteries (not shippable).
 *
 *   npm run ship-check:batteries            # dry run: prints each record's before and after
 *   npm run ship-check:batteries -- --apply # writes the changes
 *
 * Only the two categories and their two carrier rules are touched; country import rules are left for review.
 * Uses the API's configuration (STAGE, TABLE_NAME, AWS credentials).
 */
import { createDeps } from '../container';
import type { EmailSender } from '../integrations/email';
import type { FileStorage } from '../integrations/storage';
import type { AdminActor } from '../services/context';
import { migrateBatteryRules } from '../services/ship-check-admin';

const apply = process.argv.includes('--apply');
const actor: AdminActor = { type: 'ADMIN', id: 'batteries-script', email: 'batteries-script' };

async function main() {
  const unused = (what: string) => new Proxy({}, { get: () => () => { throw new Error(`${what} is not available in this script`); } });
  const deps = createDeps({ storage: unused('File storage') as FileStorage, email: unused('Email') as EmailSender });
  const { plan } = await migrateBatteryRules(deps, actor, { apply });
  for (const p of plan) console.warn(`${p.action.toUpperCase().padEnd(9)} ${p.kind} ${p.id}${p.action === 'unchanged' ? '' : `\n   before: ${JSON.stringify(p.before ?? null)}\n   after:  ${JSON.stringify(p.after)}`}`);
  console.warn(apply ? 'Applied.' : 'Dry run. Re-run with --apply to write the changes.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
