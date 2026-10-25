'use client';

import Link from 'next/link';
import { Badge, EmptyState, ErrorState, Loading } from '@/components/ui';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';
import { useCountry } from '@/lib/country';
import { inr } from '@/lib/format';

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
}

export function ProductGrid({ collection, category, kind }: { collection?: string; category?: string; kind?: 'HAMPER' }) {
  const { country } = useCountry();
  const qs = new URLSearchParams({ ...(country ? { country } : {}), ...(collection ? { collection } : {}), ...(category ? { category } : {}), ...(kind ? { kind } : {}) });
  const { data, error, loading, reload } = useApi<{ items: PublicProduct[] }>(`/public/products?${qs}`, 'public');
  if (loading) return <Loading />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data?.items.length) return <EmptyState title={kind ? t('gifts.empty') : t('shop.empty')} />;
  return (
    <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
      {data.items.map((p) => (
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
              <Link href={`/shop/item/?slug=${encodeURIComponent(p.slug)}`} className="hover:underline">{p.name}</Link>
            </h3>
            <p className="mt-1 line-clamp-2 text-sm text-charcoal-600">{p.description}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Badge tone={p.availability === 'OUT_OF_STOCK' ? 'red' : 'green'}>{t(`shop.availabilityValue.${p.availability}`)}</Badge>
              {!p.restrictions.canProceed && <Badge tone="red">{t('restriction.blocked')}</Badge>}
              {p.restrictions.canProceed && p.restrictions.warningKeys.length > 0 && <Badge tone="accent">{t('shop.restrictions')}</Badge>}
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
