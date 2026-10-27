'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { Loading } from '@/components/ui';
import { ProductDetail } from './ProductDetail';

/** /shop/item/?slug=…: sends pre-rendered products to their own page, renders the rest here. */
export function ProductBySlugQuery({ prerendered }: { prerendered: string[] }) {
  const slug = useSearchParams().get('slug') ?? '';
  const router = useRouter();
  const hasPage = prerendered.includes(slug);
  useEffect(() => {
    if (hasPage) router.replace(`/shop/${slug}/`);
  }, [hasPage, router, slug]);
  if (hasPage) return <Loading />;
  return <ProductDetail slug={slug} path={`/shop/item/?slug=${encodeURIComponent(slug)}`} />;
}
