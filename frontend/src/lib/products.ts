/** A product as GET /public/products returns it (and as the build-time snapshot stores it). */
export interface PublicProduct {
  id: string;
  slug: string;
  name: string;
  description: string;
  priceInr: number;
  images: string[];
  availability: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';
  origin?: string;
  ingredients?: string;
  weightGrams?: number;
  restrictionFlags: string[];
  restrictions: { flags: string[]; blockingFlags: string[]; warningKeys: string[]; canProceed: boolean };
  kind?: 'PRODUCT' | 'HAMPER';
  hamperContents?: { name: string; quantity: string }[];
  localDelivery?: boolean;
  internationalDelivery?: boolean;
  categorySlugs?: string[];
  collectionSlugs?: string[];
  updatedAt?: string;
}

export interface ProductFilter {
  category?: string;
  collection?: string;
  kind?: 'HAMPER';
}

/** The same filter the API applies, for showing pre-rendered products before live data loads. */
export const matchesFilter = (p: PublicProduct, f: ProductFilter) =>
  (!f.category || (p.categorySlugs ?? []).includes(f.category)) &&
  (!f.collection || (p.collectionSlugs ?? []).includes(f.collection)) &&
  (!f.kind || (p.kind ?? 'PRODUCT') === f.kind);

/**
 * A product's page: its pre-rendered `/shop/<slug>/` page when it was in the last build, else the
 * client-rendered `/shop/item/?slug=` page (products published since the last build).
 */
export const productPath = (slug: string, prerendered: ReadonlySet<string>) =>
  prerendered.has(slug) ? `/shop/${slug}/` : `/shop/item/?slug=${encodeURIComponent(slug)}`;

/** A plain-text summary for meta descriptions. */
export function summary(text: string, max = 160) {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
}
