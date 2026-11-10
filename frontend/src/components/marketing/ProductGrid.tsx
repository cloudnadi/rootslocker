'use client';

import Link from 'next/link';
import { useEffect, useMemo, type ReactNode } from 'react';
import { Badge, EmptyState, ErrorState } from '@/components/ui';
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
const humanise = (slug: string) => slug.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** Grey placeholder cards while the list loads (never a bare "Loading…" screen). */
function GridSkeleton() {
  return (
    <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label={t('common.loading')} data-testid="product-grid-skeleton">
      {[0, 1, 2].map((n) => (
        <li key={n} className="overflow-hidden rounded-3xl border border-charcoal-900/10 bg-white shadow-card">
          <div className="aspect-[4/3] animate-pulse bg-charcoal-900/10" />
          <div className="space-y-3 p-5">
            <div className="h-5 w-2/3 animate-pulse rounded bg-charcoal-900/10" />
            <div className="h-4 w-full animate-pulse rounded bg-charcoal-900/10" />
            <div className="h-4 w-1/2 animate-pulse rounded bg-charcoal-900/10" />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function ProductGrid({ collection, category, kind, catalog = [], empty, onEmpty, onCount, onItems, onChoose, chosen }: { collection?: string; category?: string; kind?: 'HAMPER'; catalog?: PublicProduct[]; empty?: ReactNode; onEmpty?: (isEmpty: boolean) => void; onCount?: (count: number | undefined) => void; onItems?: (items: PublicProduct[]) => void; /** Hampers: "Choose this hamper" selects it in the request form instead of opening the account order page. */ onChoose?: (slug: string) => void; chosen?: string }) {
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
  useEffect(() => {
    if (items) onItems?.(items);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the list itself changes
  }, [data]);
  if (!items && loading) return <GridSkeleton />;
  // A hamper list that cannot be read is shown as "no hampers yet" with the request form, not as an error screen.
  if (!items && error) return kind && empty ? <>{empty}</> : <ErrorState error={error} onRetry={reload} />;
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
            {p.kind === 'HAMPER' && (
              <p className="mt-2 flex flex-wrap gap-x-3 text-xs text-charcoal-600">
                {p.collectionSlugs?.[0] && <span>{humanise(p.collectionSlugs[0])}</span>}
                {p.restrictionFlags.includes('FOOD') && <span>{t('gifts.foodItem')}</span>}
                {p.localDelivery !== false && <span>{t('gifts.deliversIndia')}</span>}
                {p.internationalDelivery !== false && <span>{t('gifts.deliversAbroad')}</span>}
              </p>
            )}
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
            <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-4">
              <p className="text-xl font-bold">{p.kind === 'HAMPER' ? t('gifts.fromPrice', { price: inr(p.priceInr) }) : inr(p.priceInr)}</p>
              {p.kind === 'HAMPER' && p.availability !== 'OUT_OF_STOCK' && onChoose && (
                <button
                  type="button"
                  aria-pressed={chosen === p.slug}
                  onClick={() => { onChoose(p.slug); document.getElementById('request')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}
                  className="rounded-full bg-navy-800 px-4 py-2 text-xs font-bold text-mist-50 hover:bg-charcoal-700 aria-pressed:bg-accent-700"
                  data-testid="choose-hamper"
                >
                  {chosen === p.slug ? t('gifts.chosenHamper') : t('gifts.chooseHamper')}
                </button>
              )}
              {p.kind === 'HAMPER' && p.availability !== 'OUT_OF_STOCK' && onChoose && (
                <Link href={`/account/gifts/new/?product=${encodeURIComponent(p.id)}`} className="text-xs font-semibold text-navy-800 underline underline-offset-2">
                  {t('gifts.sendAsGift')}
                </Link>
              )}
              {p.kind === 'HAMPER' && p.availability !== 'OUT_OF_STOCK' && !onChoose && (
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
