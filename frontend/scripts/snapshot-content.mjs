// Before `next build`: saves the published legal pages from the API so /legal/* can be pre-rendered
// (the text is in the first HTML the browser receives, not behind a "Loading…" spinner). The pages still
// refresh from the API in the browser, so an administrator's edit shows without a rebuild.
//
//   .content/<slug>.json   { slug, title, body, updatedAt }
// Run: node scripts/snapshot-content.mjs (uses NEXT_PUBLIC_API_URL and NEXT_PUBLIC_STAGE).
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
/** Must match LEGAL_SLUGS in src/lib/legal.ts (a unit test checks this). */
export const CONTENT_SLUGS = ['terms', 'privacy', 'shipping-policy', 'refund-policy', 'cancellation-policy', 'restricted-products', 'customs-duties', 'personal-shopping-terms', 'locker-terms', 'data-processing'];

/** `root` is the frontend folder (the snapshot goes in root/.content). */
export async function snapshotContent({ apiUrl, stage, root = ROOT, log = console, fetchImpl = fetch }) {
  const dir = join(root, '.content');
  // Like the shop snapshot: local and test builds may run without an API, a real deployment must not ship
  // legal pages that cannot be read until JavaScript has run.
  const lenient = stage === 'local' || stage === 'test';
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  let saved = 0;
  for (const slug of CONTENT_SLUGS) {
    try {
      const res = await fetchImpl(`${apiUrl.replace(/\/$/, '')}/public/content/${slug}`, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`GET /public/content/${slug} → ${res.status}`);
      const page = await res.json();
      await writeFile(join(dir, `${slug}.json`), JSON.stringify({ slug, title: page.title, body: page.body, updatedAt: page.updatedAt }));
      saved++;
    } catch (err) {
      if (!lenient) throw new Error(`Could not snapshot the "${slug}" page from ${apiUrl}: ${err.message}`);
      log.warn(`[content] ${err.message} — /legal/${slug}/ will load in the browser`);
    }
  }
  log.warn(`[content] ${saved} of ${CONTENT_SLUGS.length} legal pages will be pre-rendered`);
  return saved;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  snapshotContent({ apiUrl: process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000', stage: process.env.NEXT_PUBLIC_STAGE ?? 'production' }).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
