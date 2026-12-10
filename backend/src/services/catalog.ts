import { z } from 'zod';
import { OCCASIONS, PRODUCT_KINDS, PRODUCT_STATUSES, RESTRICTION_FLAGS, SHIPPING_ELIGIBILITY, checkRestrictions, type Category, type Product } from '@rootslocker/shared';
import { badRequest } from '../lib/errors';
import { newId } from '../lib/ids';
import { ALLOWED_UPLOAD_TYPES } from '../integrations/storage';
import { parse, partialUpdate, requiredText, text } from '../lib/validation';
import { audit } from './audit';
import type { AdminActor, Deps } from './context';

const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and dashes').max(80);

export const productInput = z.object({
  slug,
  name: requiredText(160),
  description: text(5000).default(''),
  categorySlugs: z.array(slug).max(10).default([]),
  collectionSlugs: z.array(slug).max(10).default([]),
  brand: text(80).optional(),
  supplier: text(120).optional(),
  origin: text(120).optional(),
  ingredients: text(2000).optional(),
  weightGrams: z.number().int().positive().max(100_000).optional(),
  hsnCode: z.string().trim().regex(/^\d{4,8}$/, 'An HSN code has 4 to 8 digits').optional(),
  priceInr: z.number().int().nonnegative().max(1e10),
  stock: z.number().int().min(0).max(1e6).default(0),
  status: z.enum(PRODUCT_STATUSES).default('DRAFT'),
  imageKeys: z.array(z.string().max(300)).max(10).default([]),
  restrictionFlags: z.array(z.enum(RESTRICTION_FLAGS)).default([]),
  shippingEligibility: z.enum(SHIPPING_ELIGIBILITY).default('UNVERIFIED'),
  allowedCountries: z.array(z.string().length(2).toUpperCase()).default([]),
  kind: z.enum(PRODUCT_KINDS).default('PRODUCT'),
  occasions: z.array(z.enum(OCCASIONS)).max(11).default([]),
  hamperContents: z.array(z.object({ name: requiredText(120), quantity: text(40).default('') })).max(30).default([]),
  localDelivery: z.boolean().default(true),
  internationalDelivery: z.boolean().default(true),
});

/** Public projection: never exposes supplier or stock counts. */
export async function toPublicProduct(deps: Deps, p: Product, country?: string) {
  const config = await deps.repos.config.get();
  const { supplier: _s, stock, ...rest } = p;
  const images = await Promise.all(p.imageKeys.map((k) => deps.storage.presignDownload(k, 3600)));
  return {
    ...rest,
    images,
    availability: p.status === 'OUT_OF_STOCK' || stock <= 0 ? 'OUT_OF_STOCK' : stock < 5 ? 'LOW_STOCK' : 'IN_STOCK',
    restrictions: checkRestrictions({
      flags: p.restrictionFlags,
      eligibility: p.shippingEligibility,
      destinationCountry: country,
      allowedCountries: p.allowedCountries,
      countryRestrictions: config.countryRestrictions,
    }),
  };
}

export async function listPublicProducts(deps: Deps, q: { category?: string; collection?: string; country?: string; kind?: string; occasion?: string }) {
  const [published, oos] = await Promise.all([
    deps.repos.products.listByStatus('PUBLISHED', { limit: 200 }),
    deps.repos.products.listByStatus('OUT_OF_STOCK', { limit: 200 }),
  ]);
  const items = [...published.items, ...oos.items].filter(
    (p) =>
      (!q.category || p.categorySlugs.includes(q.category)) &&
      (!q.collection || p.collectionSlugs.includes(q.collection)) &&
      (!q.kind || (p.kind ?? 'PRODUCT') === q.kind) &&
      (!q.occasion || (p.occasions ?? []).includes(q.occasion as never)),
  );
  return Promise.all(items.map((p) => toPublicProduct(deps, p, q.country)));
}

export async function getPublicProduct(deps: Deps, productSlug: string, country?: string) {
  const p = await deps.repos.products.findBySlug(productSlug);
  if (!p || !['PUBLISHED', 'OUT_OF_STOCK'].includes(p.status)) throw badRequest('Product not available');
  return toPublicProduct(deps, p, country);
}

export async function createProduct(deps: Deps, input: unknown, actor: AdminActor) {
  const data = parse(productInput, input);
  const now = deps.clock.now().toISOString();
  const product: Product = { ...data, id: newId(), createdAt: now, updatedAt: now, version: 1 };
  await deps.repos.products.createWithSlug(product);
  await audit(deps, actor, 'product.created', { type: 'PRODUCT', id: product.id }, undefined, product);
  return product;
}

export async function updateProduct(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const data = parse(partialUpdate(productInput.omit({ slug: true })).extend({ expectedVersion: z.number().int() }), input);
  const p = await deps.repos.products.getOrThrow(id, 'Product');
  if (p.version !== data.expectedVersion) throw badRequest('Product was modified by someone else. Reload and retry.');
  const { expectedVersion: _v, ...changes } = data;
  const saved = await deps.repos.products.save({ ...p, ...changes });
  await audit(deps, actor, 'product.updated', { type: 'PRODUCT', id }, p, saved);
  return saved;
}

export async function presignProductImage(deps: Deps, id: string, input: unknown) {
  const data = parse(z.object({ contentType: z.string().refine((t) => t.startsWith('image/') && !!ALLOWED_UPLOAD_TYPES[t], 'Images only'), contentLength: z.number().int().positive() }), input);
  await deps.repos.products.getOrThrow(id, 'Product');
  const key = `catalog/products/${id}/${newId()}.${ALLOWED_UPLOAD_TYPES[data.contentType]}`;
  return deps.storage.presignUpload(key, data.contentType, data.contentLength);
}

export const categoryInput = z.object({
  slug,
  name: requiredText(80),
  description: text(500).optional(),
  kind: z.enum(['CATEGORY', 'COLLECTION']),
  sortOrder: z.number().int().min(0).max(1000).default(100),
});

export async function upsertCategory(deps: Deps, input: unknown, actor: AdminActor) {
  const data = parse(categoryInput, input);
  const existing = await deps.repos.categories.get(data.slug);
  const now = deps.clock.now().toISOString();
  const saved = existing
    ? await deps.repos.categories.save({ ...existing, ...data })
    : await deps.repos.categories.create({ ...data, id: data.slug, createdAt: now, updatedAt: now, version: 1 } as Category);
  await audit(deps, actor, existing ? 'category.updated' : 'category.created', { type: 'CATEGORY', id: data.slug }, existing, saved);
  return saved;
}

export async function listCategories(deps: Deps) {
  const res = await deps.repos.categories.listAll({ limit: 200 });
  return res.items.sort((a, b) => a.sortOrder - b.sortOrder);
}
