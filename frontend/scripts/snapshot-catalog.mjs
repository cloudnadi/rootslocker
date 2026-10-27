// Before `next build`: saves the published products from the API, with their images, so shop
// pages can be pre-rendered as static HTML that search engines can read.
//
//   .catalog/products.json        the products (image URLs rewritten to the copies below)
//   public/catalog/<slug>/<n>.ext the product images (stable URLs; the API's links expire)
//
// Products published after a build still work at /shop/item/?slug=… until the next build.
// Run: node scripts/snapshot-catalog.mjs (uses NEXT_PUBLIC_API_URL and NEXT_PUBLIC_STAGE).
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** Static routes under /shop/ that a product slug must not shadow. */
export const RESERVED_SLUGS = ['item', 'cart'];
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Products that get their own page: valid, unreserved slugs, first occurrence only. */
export function prerenderable(products) {
  const seen = new Set();
  return products.filter((p) => {
    if (typeof p?.slug !== 'string' || !SLUG.test(p.slug) || RESERVED_SLUGS.includes(p.slug) || seen.has(p.slug)) return false;
    seen.add(p.slug);
    return true;
  });
}

/** The image extension for a Content-Type, or undefined if it is not an allowed image. */
export function imageExtension(contentType) {
  return IMAGE_TYPES[String(contentType ?? '').split(';')[0].trim().toLowerCase()];
}

async function fetchJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  return res.json();
}

async function copyImage(imageDir, url, slug, index) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  const ext = imageExtension(res.headers.get('content-type'));
  if (!res.ok || !ext) throw new Error(`image ${index + 1} of ${slug}: ${res.status} ${res.headers.get('content-type')}`);
  const body = Buffer.from(await res.arrayBuffer());
  if (body.length > MAX_IMAGE_BYTES) throw new Error(`image ${index + 1} of ${slug} is larger than 10 MB`);
  await mkdir(join(imageDir, slug), { recursive: true });
  await writeFile(join(imageDir, slug, `${index + 1}.${ext}`), body);
  return `/catalog/${slug}/${index + 1}.${ext}`;
}

/** `root` is the frontend folder (the snapshot goes in root/.catalog, images in root/public/catalog). */
export async function snapshot({ apiUrl, stage, root = ROOT, log = console }) {
  const snapshotFile = join(root, '.catalog', 'products.json');
  const imageDir = join(root, 'public', 'catalog');
  // Local and test builds may run without an API; a real deployment must not silently drop the
  // shop pages (the S3 sync would delete them), so there a failure stops the build.
  const lenient = stage === 'local' || stage === 'test';
  await rm(imageDir, { recursive: true, force: true });
  let products = [];
  try {
    products = prerenderable((await fetchJson(`${apiUrl.replace(/\/$/, '')}/public/products`)).items ?? []);
    for (const p of products) {
      const copies = [];
      for (const [i, url] of (p.images ?? []).entries()) {
        try {
          copies.push(await copyImage(imageDir, url, p.slug, i));
        } catch (err) {
          if (!lenient) throw err;
          log.warn(`[catalog] skipped ${err.message}`);
        }
      }
      p.images = copies;
    }
  } catch (err) {
    if (!lenient) throw new Error(`Could not snapshot the shop catalogue from ${apiUrl}: ${err.message}`);
    log.warn(`[catalog] ${err.message} — building without pre-rendered product pages`);
    products = [];
  }
  await mkdir(dirname(snapshotFile), { recursive: true });
  await writeFile(snapshotFile, JSON.stringify({ generatedAt: new Date().toISOString(), products }, null, 2));
  log.warn(`[catalog] ${products.length} product pages will be pre-rendered`);
  return products;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  snapshot({ apiUrl: process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000', stage: process.env.NEXT_PUBLIC_STAGE ?? 'production' }).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
