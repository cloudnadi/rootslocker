'use client';

import Link from 'next/link';
import { useState } from 'react';
import { cx } from '@/components/ui';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';
import { useCart } from '@/lib/cart';
import type { PublicProduct } from '@/lib/products';
import { ProductGrid } from './ProductGrid';

export function ShopBrowser({ catalog }: { catalog?: PublicProduct[] }) {
  const [category, setCategory] = useState<string>();
  const { data } = useApi<{ items: { slug: string; name: string; kind: string }[] }>('/public/categories', 'public');
  const { count } = useCart();
  return (
    <div>
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <nav aria-label={t('shop.categories')} className="flex flex-wrap gap-2">
          {[{ slug: undefined, name: t('shop.allProducts') }, ...(data?.items ?? [])].map((c) => (
            <button
              key={c.slug ?? 'all'}
              onClick={() => setCategory(c.slug)}
              aria-pressed={category === c.slug}
              className={cx('rounded-full border px-4 py-1.5 text-sm font-semibold', category === c.slug ? 'border-charcoal-900 bg-navy-800 text-mist-50' : 'border-charcoal-900/20 bg-white')}
            >
              {c.name}
            </button>
          ))}
        </nav>
        <Link href="/shop/cart/" className="rounded-full bg-accent-400 px-4 py-2 text-sm font-bold text-charcoal-950">
          {t('shop.cart')} ({count})
        </Link>
      </div>
      <ProductGrid category={category} catalog={catalog} />
    </div>
  );
}
