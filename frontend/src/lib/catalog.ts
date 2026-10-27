import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PublicProduct } from './products';

let cached: PublicProduct[] | undefined;

/**
 * Build time only (server components): the products saved by scripts/snapshot-catalog.mjs before
 * `next build`. Empty when no snapshot exists, e.g. under `next dev`.
 */
export function catalogProducts(): PublicProduct[] {
  if (!cached) {
    try {
      cached = (JSON.parse(readFileSync(join(process.cwd(), '.catalog', 'products.json'), 'utf8')) as { products: PublicProduct[] }).products;
    } catch {
      cached = [];
    }
  }
  return cached;
}

export const catalogProduct = (slug: string) => catalogProducts().find((p) => p.slug === slug);
