/**
 * Adds three received test parcels (three different sellers, each with a photo, weight and dimensions) to a
 * locker, so combining parcels into one shipment can be tested on dev.
 *
 *   npm run seed:test-items -- ROOTS-001001            # dry run: says what it would add
 *   npm run seed:test-items -- ROOTS-001001 --apply    # adds them
 *
 * Idempotent: a parcel whose name already exists in that locker is skipped. Every parcel is named
 * "TEST – …" so it is easy to recognise and remove. Uses the API's configuration (STAGE, TABLE_NAME,
 * UPLOADS_BUCKET, AWS credentials); the photo is a small generated PNG uploaded to the uploads bucket.
 */
import { createDeps } from '../container';
import type { EmailSender } from '../integrations/email';
import type { AdminActor } from '../services/context';
import { presignReceivePhoto, receivePackage } from '../services/locker';

const lockerId = process.argv[2];
const apply = process.argv.includes('--apply');
if (!lockerId || !/^ROOTS-\d{6,}$/.test(lockerId)) throw new Error('Usage: seed-test-items.ts ROOTS-001001 [--apply]');

const actor: AdminActor = { type: 'ADMIN', id: 'seed-script', email: 'seed-script' };
// A 1×1 PNG: enough to prove the photo pipeline end to end.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const PARCELS = [
  { productName: 'TEST – Kanjivaram silk saree', seller: 'Nalli Silks', weightGrams: 900, dimensions: { lengthCm: 30, widthCm: 20, heightCm: 10 } },
  { productName: 'TEST – Brass pooja lamp', seller: 'Pothys', weightGrams: 1200, dimensions: { lengthCm: 25, widthCm: 25, heightCm: 15 } },
  { productName: 'TEST – Handloom cotton towels (set of 4)', seller: 'Fabindia', weightGrams: 700, dimensions: { lengthCm: 28, widthCm: 22, heightCm: 12 } },
];

async function main() {
  const unused = new Proxy({}, { get: () => () => { throw new Error('Email is not available in this script'); } }) as EmailSender;
  const deps = createDeps({ email: unused });
  const locker = await deps.repos.lockers.getOrThrow(lockerId!, 'Locker');
  const existing = new Set((await deps.repos.items.listAllByOwner(locker.userId)).filter((i) => i.lockerId === lockerId).map((i) => i.productName));
  let added = 0;
  for (const p of PARCELS) {
    if (existing.has(p.productName)) {
      console.warn(`Skipping "${p.productName}": already in ${lockerId}`);
      continue;
    }
    if (!apply) {
      console.warn(`Would add "${p.productName}" (${p.seller}, ${p.weightGrams} g)`);
      continue;
    }
    const up = await presignReceivePhoto(deps, lockerId!, { kind: 'EXTERIOR', contentType: 'image/png', contentLength: PNG.length });
    const res = await fetch(up.url, { method: up.method, headers: up.headers, body: PNG });
    if (!res.ok) throw new Error(`Photo upload failed (${res.status})`);
    const item = await receivePackage(deps, { lockerId, ...p, condition: 'GOOD', photos: [{ photoId: up.photoId, kind: 'EXTERIOR', key: up.key }] }, actor);
    console.warn(`Added "${item.productName}" (${item.id})`);
    added++;
  }
  console.warn(apply ? `Added ${added} test parcel(s) to ${lockerId}.` : 'Dry run. Re-run with --apply to add them.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
