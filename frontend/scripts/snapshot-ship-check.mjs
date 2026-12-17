// Before `next build`: saves the "Can I ship this?" rules, categories, EU members and notices so the
// "Can I send X to Y?" pages (/can-i-ship-this/<product>-to-<country>/) can be pre-rendered from the same rules
// as the live checker. Which topics get a page is decided at build time (shared/src/ship-check-topics.ts):
// only topics whose rules are all verified.
//
//   .ship-check/rules.json   { generatedAt, source: 'api', live } or { generatedAt, source: 'seed' | 'fixture', dataset }
//
// Sources, in order:
//   1. SHIP_CHECK_FIXTURE=<path to a dataset file>  local and test builds only (the E2E build uses one)
//   2. GET <NEXT_PUBLIC_API_URL>/public/ship-check/rules   the live rules (CI and deployments)
//   3. rootslocker_seed_rules.json                  local and test builds only, when the API is not running
//
// A real deployment never falls back: the S3 sync would delete published pages, so a failure stops the build.
// Run: node scripts/snapshot-ship-check.mjs (uses NEXT_PUBLIC_API_URL, NEXT_PUBLIC_STAGE and SHIP_CHECK_FIXTURE).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SEED_FILE = join(ROOT, '..', 'rootslocker_seed_rules.json');

/** A dataset file (seed format) must at least have rules and categories. */
function assertDataset(d, what) {
  if (!d || !Array.isArray(d.rules) || !Array.isArray(d.categories) || !d.meta) throw new Error(`${what} is not a rules dataset`);
  return d;
}

/** The API answer must have rules and categories. */
function assertLive(d) {
  if (!d || !Array.isArray(d.rules) || !Array.isArray(d.categories) || !Array.isArray(d.euMembers)) throw new Error('unexpected answer from /public/ship-check/rules');
  return d;
}

/** `root` is the frontend folder (the snapshot goes in root/.ship-check). */
export async function snapshotShipCheck({ apiUrl, stage, fixture, root = ROOT, seedFile = SEED_FILE, log = console, fetchImpl = fetch }) {
  const file = join(root, '.ship-check', 'rules.json');
  const lenient = stage === 'local' || stage === 'test';
  const generatedAt = new Date().toISOString();
  let out;
  if (fixture) {
    if (!lenient) throw new Error(`SHIP_CHECK_FIXTURE is for local and test builds only (stage is "${stage}")`);
    out = { generatedAt, source: 'fixture', dataset: assertDataset(JSON.parse(await readFile(resolve(fixture), 'utf8')), fixture) };
  } else {
    try {
      const res = await fetchImpl(`${apiUrl.replace(/\/$/, '')}/public/ship-check/rules`, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`GET /public/ship-check/rules → ${res.status}`);
      out = { generatedAt, source: 'api', live: assertLive(await res.json()) };
    } catch (err) {
      if (!lenient) throw new Error(`Could not snapshot the "Can I ship this?" rules from ${apiUrl}: ${err.message}`);
      log.warn(`[ship-check] ${err.message} — using ${seedFile}`);
      out = { generatedAt, source: 'seed', dataset: assertDataset(JSON.parse(await readFile(seedFile, 'utf8')), seedFile) };
    }
  }
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(out));
  const rules = out.source === 'api' ? out.live.rules : out.dataset.rules;
  log.warn(`[ship-check] ${rules.length} rules (${rules.filter((r) => r.verified).length} verified) from ${out.source}; topic pages are decided during next build`);
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  snapshotShipCheck({
    apiUrl: process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000',
    stage: process.env.NEXT_PUBLIC_STAGE ?? 'production',
    fixture: process.env.SHIP_CHECK_FIXTURE || undefined,
  }).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
