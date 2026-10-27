import { notFound } from 'next/navigation';
import { ProductDetail } from '@/components/marketing/ProductDetail';
import { catalogProduct, catalogProducts } from '@/lib/catalog';
import { env } from '@/lib/env';
import { summary } from '@/lib/products';
import { pageMetadata } from '@/lib/seo';

/** One static page per product in the build-time snapshot (scripts/snapshot-catalog.mjs). */
export const dynamicParams = false;
// A static export needs at least one page per route, so an empty catalogue gets a placeholder
// that renders the 404 page ("_" can never be a product slug).
const NO_PRODUCTS = '_';
export function generateStaticParams() {
  const products = catalogProducts();
  return products.length ? products.map((p) => ({ slug: p.slug })) : [{ slug: NO_PRODUCTS }];
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const p = catalogProduct((await params).slug);
  if (!p) return {};
  const base = pageMetadata({ title: p.name, description: summary(p.description || p.name), path: `/shop/${p.slug}/` });
  const image = p.images[0] ? [{ url: `${env.siteUrl}${p.images[0]}`, alt: p.name }] : base.openGraph?.images;
  return { ...base, openGraph: { ...base.openGraph, images: image }, twitter: { ...base.twitter, images: p.images[0] ? [`${env.siteUrl}${p.images[0]}`] : undefined } };
}

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const p = catalogProduct((await params).slug);
  if (!p) notFound();
  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
      <ProductDetail slug={p.slug} initial={p} path={`/shop/${p.slug}/`} />
    </div>
  );
}
