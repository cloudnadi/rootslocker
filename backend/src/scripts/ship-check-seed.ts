/**
 * Idempotent seed for "Can I ship this?":
 *   npm run ship-check:seed
 *
 * Loads rootslocker_seed_rules.json (categories, destinations, EU members, sources, notices and
 * rules) without changing anything that already exists, retires the first Japan-only draft rules
 * (writing a backup of any that were edited or verified), and fills profiles' destination country
 * from their default address where we cover it.
 *
 * Uses the same configuration as the API: in AWS set STAGE and TABLE_NAME (and AWS credentials);
 * with STAGE=local it runs against an in-memory store (useful only as a dry run).
 */
import { writeFileSync } from 'node:fs';
import { createDeps } from '../container';
import type { AdminActor } from '../services/context';
import { customerDestination } from '../services/ship-check';
import { loadStarterDataset } from '../services/ship-check-admin';

const actor: AdminActor = { type: 'ADMIN', id: 'seed-script', email: 'seed-script' };

async function main() {
  const deps = createDeps();
  const result = await loadStarterDataset(deps, actor);
  console.warn('Dataset:', JSON.stringify({ ...result, legacy: { retired: result.legacy.retired, backedUp: result.legacy.backup.length } }));
  if (result.legacy.backup.length) {
    const file = `ship-check-legacy-backup-${new Date().toISOString().slice(0, 10)}.json`;
    writeFileSync(file, JSON.stringify(result.legacy.backup, null, 2));
    console.warn(`Backed up ${result.legacy.backup.length} edited/verified legacy rules to ${file}`);
  }

  let filled = 0;
  let cursor: string | undefined;
  do {
    const page = await deps.repos.users.listAll({ limit: 100, cursor });
    for (const profile of page.items) {
      if (profile.destinationCountry) continue;
      const { suggested } = await customerDestination(deps, profile.userId);
      if (!suggested) continue;
      await deps.repos.users.save({ ...profile, destinationCountry: suggested });
      filled++;
    }
    cursor = page.nextCursor;
  } while (cursor);
  console.warn(`Profiles given a destination country: ${filled}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
