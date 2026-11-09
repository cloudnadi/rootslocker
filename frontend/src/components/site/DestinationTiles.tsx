'use client';

import Link from 'next/link';
import { groupDestinations, regionLabel } from '@rootslocker/shared';
import { t } from '@/i18n';
import { usePublicConfig } from '@/lib/public-config';
import { CALCULATOR_EUROPE_HREF, calculatorHref } from '@/lib/site';

const tile = 'group flex h-full flex-col justify-between rounded-2xl border border-line bg-mist-50 p-5 transition hover:border-navy-700';

/** Home-page destination tiles, built from the supported-destinations configuration. Europe is one tile naming its countries. */
export function DestinationTiles() {
  const { config } = usePublicConfig();
  const { europe, other } = groupDestinations(config.supportedCountries);
  return (
    <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
      {other.map((c) => (
        <li key={c.code}>
          <Link href={calculatorHref(c.code)} className={tile} aria-label={t('site.home.destinationsCta', { country: c.name })}>
            <span className="text-xs font-bold tracking-widest text-accent-700">{c.code}</span>
            <span className="mt-6 font-semibold text-navy-900">{c.name}</span>
            <span className="mt-1 text-xs text-muted group-hover:text-navy-800" aria-hidden="true">→</span>
          </Link>
        </li>
      ))}
      {europe.length > 0 && (
        <li className="col-span-2 sm:col-span-3 lg:col-span-4">
          <Link href={CALCULATOR_EUROPE_HREF} className={tile} aria-label={t('site.home.destinationsCta', { country: regionLabel('Europe', europe.length) })}>
            <span className="text-xs font-bold tracking-widest text-accent-700">EU</span>
            <span className="mt-6 font-semibold text-navy-900">{regionLabel('Europe', europe.length)}</span>
            <span className="mt-1 text-xs text-muted">{europe.map((c) => c.name).join(', ')}</span>
          </Link>
        </li>
      )}
    </ul>
  );
}
