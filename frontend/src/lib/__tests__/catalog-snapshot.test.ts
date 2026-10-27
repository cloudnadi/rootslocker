import { createServer, type Server } from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error -- plain ES module run by node before `next build`
import { imageExtension, prerenderable, snapshot } from '../../../scripts/snapshot-catalog.mjs';
import { matchesFilter, productPath, summary, type PublicProduct } from '../products';

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const quiet = { warn: () => {} };

describe('prerenderable', () => {
  it('keeps valid, unreserved, unique slugs only', () => {
    const out = prerenderable([{ slug: 'banana-chips' }, { slug: 'cart' }, { slug: 'item' }, { slug: 'Bad Slug' }, { slug: '../x' }, { slug: 'banana-chips' }, {}]);
    expect(out.map((p: { slug: string }) => p.slug)).toEqual(['banana-chips']);
  });
});

describe('imageExtension', () => {
  it('accepts the upload image types only', () => {
    expect(imageExtension('image/jpeg')).toBe('jpg');
    expect(imageExtension('image/PNG; charset=binary')).toBe('png');
    expect(imageExtension('image/webp')).toBe('webp');
    expect(imageExtension('application/pdf')).toBeUndefined();
    expect(imageExtension(null)).toBeUndefined();
  });
});

describe('snapshot', () => {
  let server: Server;
  let api: string;
  let root: string;
  let products: unknown;
  let failProducts = false;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'catalog-'));
    failProducts = false;
    server = createServer((req, res) => {
      if (req.url === '/public/products') {
        if (failProducts) return void res.writeHead(500).end();
        return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ items: products }));
      }
      if (req.url?.startsWith('/img/ok')) return void res.writeHead(200, { 'content-type': 'image/png' }).end(PNG);
      if (req.url?.startsWith('/img/pdf')) return void res.writeHead(200, { 'content-type': 'application/pdf' }).end('%PDF');
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    await new Promise((r) => server.close(r));
    await rm(root, { recursive: true, force: true });
  });

  it('saves products and copies their images to stable paths', async () => {
    products = [{ slug: 'ghee', name: 'Ghee', images: [`${api}/img/ok?X-Amz-Signature=abc`, `${api}/img/ok2`] }, { slug: 'cart', name: 'Clash', images: [] }];
    const out = await snapshot({ apiUrl: api, stage: 'production', root, log: quiet });
    expect(out).toEqual([{ slug: 'ghee', name: 'Ghee', images: ['/catalog/ghee/1.png', '/catalog/ghee/2.png'] }]);
    expect(await readFile(join(root, 'public/catalog/ghee/1.png'))).toEqual(PNG);
    expect(JSON.parse(await readFile(join(root, '.catalog/products.json'), 'utf8')).products).toEqual(out);
  });

  it('fails a real deployment build when the API or an image cannot be read', async () => {
    failProducts = true;
    await expect(snapshot({ apiUrl: api, stage: 'production', root, log: quiet })).rejects.toThrow(/Could not snapshot the shop catalogue/);
    failProducts = false;
    products = [{ slug: 'ghee', name: 'Ghee', images: [`${api}/img/pdf`] }];
    await expect(snapshot({ apiUrl: api, stage: 'production', root, log: quiet })).rejects.toThrow(/image 1 of ghee/);
  });

  it('local and test builds carry on: bad images are skipped, a missing API means no product pages', async () => {
    products = [{ slug: 'ghee', name: 'Ghee', images: [`${api}/img/pdf`, `${api}/img/ok`] }];
    expect(await snapshot({ apiUrl: api, stage: 'test', root, log: quiet })).toEqual([{ slug: 'ghee', name: 'Ghee', images: ['/catalog/ghee/2.png'] }]);
    failProducts = true;
    expect(await snapshot({ apiUrl: api, stage: 'local', root, log: quiet })).toEqual([]);
    expect(await readdir(join(root, 'public')).catch(() => [])).toEqual([]); // old images are removed
  });
});

describe('product helpers', () => {
  const p = { slug: 'banana-chips', kind: 'PRODUCT', categorySlugs: ['snacks'], collectionSlugs: ['onam'] } as PublicProduct;

  it('links to the pre-rendered page when there is one', () => {
    expect(productPath('banana-chips', new Set(['banana-chips']))).toBe('/shop/banana-chips/');
    expect(productPath('new thing', new Set())).toBe('/shop/item/?slug=new%20thing');
  });

  it('filters like the API', () => {
    expect(matchesFilter(p, { category: 'snacks', collection: 'onam' })).toBe(true);
    expect(matchesFilter(p, { collection: 'diwali' })).toBe(false);
    expect(matchesFilter(p, { kind: 'HAMPER' })).toBe(false);
  });

  it('summarises long descriptions on a word boundary', () => {
    expect(summary('Short text.')).toBe('Short text.');
    const s = summary(`${'word '.repeat(60)}end`);
    expect(s.length).toBeLessThanOrEqual(160);
    expect(s.endsWith('word…')).toBe(true);
  });
});
