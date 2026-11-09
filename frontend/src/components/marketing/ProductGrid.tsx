'use client';

import Link from 'next/link';
import { useEffect, useMemo, type ReactNode } from 'react';
import { Badge, EmptyState, ErrorState, Loading } from '@/components/ui';
import { restrictionReasonText } from '@/components/ui/workflow';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';
import { useCountry } from '@/lib/country';
import { inr } from '@/lib/format';
import { matchesFilter, productPath, type PublicProduct } from '@/lib/products';

export type { PublicProduct };

/**
 * Products from the API. `catalog` is the build-time snapshot: its matching products are in the
 * static HTML (so search engines see them) and shown until the live list, with the visitor's
 * country restrictions, has loaded.
 */
export function ProductGrid({ collection, category, kind, catalog = [], empty, onEmpty, onCount }: { collection?: string; category?: string; kind?: 'HAMPER'; catalog?: PublicProduct[]; empty?: ReactNode; onEmpty?: (isEmpty: boolean) => void; onCount?: (count: number | undefined) => void }) {
  const { country } = useCountry();
  const qs = new URLSearchParams({ ...(country ? { country } : {}), ...(collection ? { collection } : {}), ...(category ? { category } : {}), ...(kind ? { kind } : {}) });
  const { data, error, loading, reload } = useApi<{ items: PublicProduct[] }>(`/public/products?${qs}`, 'public');
  const prerendered = useMemo(() => new Set(catalog.map((p) => p.slug)), [catalog]);
  const initial = useMemo(() => catalog.filter((p) => matchesFilter(p, { collection, category, kind })), [catalog, collection, category, kind]);
  const items = data?.items ?? (initial.length ? initial : undefined);
  const isEmpty = !!items && !items.length;
  useEffect(() => onEmpty?.(isEmpty), [isEmpty, onEmpty]);
  // The number of products once known (live list, or a non-empty snapshot); undefined while still unknown.
  const count = items?.length;
  useEffect(() => onCount?.(count), [count, onCount]);
  if (!items && loading) return <Loading />;
  if (!items && error) return <ErrorState error={error} onRetry={reload} />;
  if (!items?.length) return empty ?? <EmptyState title={kind ? t('gifts.empty') : t('shop.empty')} />;
  return (
    <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3" data-testid="product-grid" data-live={data ? 'true' : 'false'}>
      {items.map((p) => (
        <li key={p.id} className="flex flex-col overflow-hidden rounded-3xl border border-charcoal-900/10 bg-white shadow-card">
          <div className="flex aspect-[4/3] items-center justify-center bg-gradient-to-br from-mist-200 to-accent-100">
            {p.images[0] ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.images[0]} alt="" className="h-full w-full object-cover" />
            ) : (
              <span className="font-display text-2xl text-accent-700" aria-hidden="true">{p.name.slice(0, 1)}</span>
            )}
          </div>
          <div className="flex flex-1 flex-col p-5">
            <h3 className="font-bold text-charcoal-950">
              <Link href={productPath(p.slug, prerendered)} className="hover:underline">{p.name}</Link>
            </h3>
            <p className="mt-1 line-clamp-2 text-sm text-charcoal-600">{p.description}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Badge tone={p.availability === 'OUT_OF_STOCK' ? 'red' : 'green'}>{t(`shop.availabilityValue.${p.availability}`)}</Badge>
              {!p.restrictions.canProceed && <Badge tone="red">{t('restriction.blocked')}</Badge>}
              {p.restrictions.canProceed && restrictionReasonText(p.restrictions) && <Badge tone="accent">{t('shop.restrictions')}</Badge>}
            </div>
            {p.kind === 'HAMPER' && p.hamperContents?.length ? (
              <ul className="mt-3 space-y-0.5 text-xs text-charcoal-700">
                {p.hamperContents.slice(0, 4).map((c) => <li key={c.name}>· {c.name}{c.quantity ? ` (${c.quantity})` : ''}</li>)}
                {p.hamperContents.length > 4 && <li>+ {p.hamperContents.length - 4} more</li>}
              </ul>
            ) : null}
            <div className="mt-auto flex items-center justify-between gap-3 pt-4">
              <p className="text-xl font-bold">{inr(p.priceInr)}</p>
              {p.kind === 'HAMPER' && p.availability !== 'OUT_OF_STOCK' && (
                <Link href={`/account/gifts/new/?product=${encodeURIComponent(p.id)}`} className="rounded-full bg-navy-800 px-4 py-2 text-xs font-bold text-mist-50 hover:bg-charcoal-700">
                  {t('gifts.sendAsGift')}
                </Link>
              )}
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
