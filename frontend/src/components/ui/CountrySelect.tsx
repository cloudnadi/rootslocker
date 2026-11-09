'use client';

import { getCountry, groupDestinations } from '@rootslocker/shared';
import type { ReactNode, SelectHTMLAttributes } from 'react';
import { t } from '@/i18n';
import { usePublicConfig } from '@/lib/public-config';
import { Select } from './index';

/** Destination-country picker (the countries we ship to) with an explicit "select" prompt — no market is pre-assumed. */
export function CountrySelect({ label, error, hint, ...rest }: { label: string; error?: string; hint?: ReactNode } & SelectHTMLAttributes<HTMLSelectElement>) {
  // An existing customer whose country is not a launch destination keeps seeing it, so saving never silently changes it.
  // The countries we ship to: the same list as the calculator, footer and FAQ (the live admin setting), A–Z.
  const { config } = usePublicConfig();
  const { europe, other } = groupDestinations(config.supportedCountries);
  const destinations = [...europe, ...other].sort((a, b) => a.name.localeCompare(b.name, 'en'));
  const chosen = rest.value ?? rest.defaultValue;
  const current = typeof chosen === 'string' ? getCountry(chosen) : undefined;
  const extra = current && !destinations.some((c) => c.code === current.code) ? [current] : [];
  return (
    <Select label={label} error={error} hint={hint} {...rest}>
      <option value="" disabled>{t('common.selectCountryPlaceholder')}</option>
      {[...destinations, ...extra].map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
    </Select>
  );
}
