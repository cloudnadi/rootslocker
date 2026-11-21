'use client';

import Link from 'next/link';
import { SUPPORTED_DESTINATION_CODES, groupDestinations, regionLabel } from '@rootslocker/shared';
import { t } from '@/i18n';
import { CALCULATOR_EUROPE_HREF, calculatorHref } from '@/lib/site';

const tile = 'group flex h-full flex-col justify-between rounded-2xl border border-line bg-mist-50 p-5 transition hover:border-navy-700';

/** Home-page destination tiles, built from the supported-destinations configuration. Europe is one tile naming its countries. */
export function DestinationTiles() {
  const { europe, other } = groupDestinations(SUPPORTED_DESTINATION_CODES);
  return (
    <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
      {other.map((c) => (
        <li key={c.code}>
          <Link href={calculatorHref(c.code)} className={tile}>
            <span aria-hidden="true" className="text-xs font-bold tracking-widest text-accent-700">{c.code}</span>
            <span className="mt-6 font-semibold text-navy-900"><span className="sr-only">{t('site.home.destinationsCta', { country: '' })}</span>{c.name}</span>
            <span className="mt-1 text-xs text-muted group-hover:text-navy-800" aria-hidden="true">→</span>
          </Link>
        </li>
      ))}
      {europe.length > 0 && (
        <li className="col-span-2 sm:col-span-3 lg:col-span-4">
          <Link href={CALCULATOR_EUROPE_HREF} className={tile}>
            <span aria-hidden="true" className="text-xs font-bold tracking-widest text-accent-700">EU</span>
            <span className="mt-6 font-semibold text-navy-900"><span className="sr-only">{t('site.home.destinationsCta', { country: '' })}</span>{regionLabel('Europe', europe.length)}</span>
            <span className="mt-1 text-xs text-muted">{europe.map((c) => c.name).join(', ')}</span>
          </Link>
        </li>
      )}
    </ul>
  );
}
