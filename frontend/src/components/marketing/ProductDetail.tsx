'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { JsonLd } from '@/components/JsonLd';
import { Alert, Badge, Button, DefinitionList, ErrorState, Loading } from '@/components/ui';
import { RestrictionNotice } from '@/components/ui/workflow';
import { t } from '@/i18n';
import { api, useApi } from '@/lib/api';
import { useCart } from '@/lib/cart';
import { useCountry } from '@/lib/country';
import { env } from '@/lib/env';
import { inr, weight } from '@/lib/format';
import type { PublicProduct } from '@/lib/products';
import { RawImage } from '@/components/ui/RawImage';

/** amountInr = carrier charge; shippingChargeInr = carrier charge + our shipping handling fee (what the customer pays). */
interface Option { carrierName: string; amountInr: number; shippingChargeInr?: number }

/**
 * One product. `initial` is the build-time snapshot on a pre-rendered page: it is in the static
 * HTML and shown until live data (current price, stock, the visitor's country restrictions) loads.
 * Buying waits for live data. `path` is the page's own URL, for structured data.
 */
export function ProductDetail({ slug, initial, path }: { slug: string; initial?: PublicProduct; path: string }) {
  const { country, info } = useCountry();
  const { data, error, loading, reload } = useApi<PublicProduct>(slug ? `/public/products/${encodeURIComponent(slug)}${country ? `?country=${country}` : ''}` : null, 'public');
  const p = data ?? initial;
  const live = !!data;
  const cart = useCart();
  const [added, setAdded] = useState(false);
  const [shipping, setShipping] = useState<Option | null | undefined>();

  useEffect(() => {
    if (!p?.weightGrams || !country) return;
    api<{ options: Option[] }>('/public/shipping-estimate', { realm: 'public', body: { weightGrams: p.weightGrams, country } })
      .then((r) => setShipping(r.options[0] ?? null))
      .catch(() => setShipping(null));
  }, [p?.weightGrams, country]);

  useDocumentTitle(initial ? undefined : p?.name);

  if (!p && loading) return <Loading />;
  if (!p) return <ErrorState error={error ?? { message: t('common.notFound') }} onRetry={reload} />;

  const canBuy = p.availability !== 'OUT_OF_STOCK' && p.restrictions.canProceed;
  return (
    <article className="grid gap-10 lg:grid-cols-2" data-testid="product-detail" data-live={live ? 'true' : 'false'}>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'Product',
          name: p.name,
          description: p.description,
          image: p.images,
          countryOfOrigin: p.origin,
          offers: { '@type': 'Offer', priceCurrency: 'INR', price: (p.priceInr / 100).toFixed(2), availability: p.availability === 'OUT_OF_STOCK' ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock', url: `${env.siteUrl}${path}` },
        }}
      />
      <div className="flex aspect-square items-center justify-center overflow-hidden rounded-3xl bg-gradient-to-br from-mist-200 to-accent-100">
        {p.images[0] ? (
          <RawImage src={p.images[0]} alt={p.name} className="h-full w-full object-cover" />
        ) : (
          <span className="font-display text-6xl text-accent-700" aria-hidden="true">{p.name.slice(0, 1)}</span>
        )}
      </div>
      <div>
        <Link href="/shop/" className="text-sm font-semibold text-accent-700">← {t('shop.title')}</Link>
        <h1 className="mt-3 font-display text-3xl font-semibold sm:text-4xl">{p.name}</h1>
        <p className="mt-4 text-2xl font-bold">{inr(p.priceInr)}</p>
        <div className="mt-3"><Badge tone={p.availability === 'OUT_OF_STOCK' ? 'red' : 'green'}>{t(`shop.availabilityValue.${p.availability}`)}</Badge></div>
        <p className="mt-6 whitespace-pre-line text-charcoal-700">{p.description}</p>
        <div className="mt-6">
          <DefinitionList
            rows={[
              [t('shop.origin'), p.origin],
              [t('shop.weight'), weight(p.weightGrams)],
              [t('shop.ingredients'), p.ingredients],
              [info ? `${t('shop.estimatedShipping')} (${info.name})` : t('shop.estimatedShipping'), !info ? t('common.selectCountryPlaceholder') : shipping === undefined ? '…' : shipping ? `${inr(shipping.shippingChargeInr ?? shipping.amountInr)} · ${shipping.carrierName}` : t('shipments.noEstimate')],
            ]}
          />
        </div>
        {p.kind === 'HAMPER' && !!p.hamperContents?.length && (
          <section className="mt-6 rounded-2xl bg-navy-800 p-5 text-mist-100" aria-labelledby="inside">
            <h2 id="inside" className="font-display text-xl text-accent-300">{t('gifts.whatsInside')}</h2>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {p.hamperContents.map((c) => (
                <li key={c.name} className="flex justify-between gap-3 border-b border-white/10 pb-1 text-sm">
                  <span>{c.name}</span>
                  <span className="text-mist-300">{c.quantity}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!live && error && <div className="mt-6"><Alert tone="warning">{t('shop.noLongerAvailable')}</Alert></div>}
        <div className="mt-6"><RestrictionNotice restrictions={p.restrictions} /></div>
        <p className="mt-4 text-sm text-charcoal-600">{t('shop.storeNote')}</p>
        {p.kind === 'HAMPER' && p.availability !== 'OUT_OF_STOCK' && (
          <Link href={`/account/gifts/new/?product=${encodeURIComponent(p.slug)}`} className="mr-3 mt-6 inline-flex rounded-full bg-accent-400 px-8 py-3 text-sm font-bold text-charcoal-950 hover:bg-accent-300">
            {t('gifts.sendAsGift')}
          </Link>
        )}
        <Button
          className="mt-6 px-8 py-3"
          disabled={!live || !canBuy}
          onClick={() => {
            cart.add({ productId: p.id, slug: p.slug, name: p.name, priceInr: p.priceInr });
            setAdded(true);
          }}
        >
          {added ? t('shop.added') : t('shop.addToCart')}
        </Button>
        {added && <Link href="/shop/cart/" className="ml-4 font-semibold text-accent-700 underline">{t('shop.cart')} ({cart.count})</Link>}
      </div>
    </article>
  );
}

function useDocumentTitle(title?: string) {
  useEffect(() => {
    if (title) document.title = `${title} | RootsLocker`;
  }, [title]);
}
