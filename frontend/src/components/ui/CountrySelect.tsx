'use client';

import { LAUNCH_DESTINATIONS, getCountry } from '@rootslocker/shared';
import type { ReactNode, SelectHTMLAttributes } from 'react';
import { t } from '@/i18n';
import { Select } from './index';

/** Destination-country picker with an explicit "select" prompt — no market is pre-assumed. */
export function CountrySelect({ label, error, hint, ...rest }: { label: string; error?: string; hint?: ReactNode } & SelectHTMLAttributes<HTMLSelectElement>) {
  // An existing customer whose country is not a launch destination keeps seeing it, so saving never silently changes it.
  const current = typeof rest.value === 'string' ? getCountry(rest.value) : undefined;
  const extra = current && !LAUNCH_DESTINATIONS.some((c) => c.code === current.code) ? [current] : [];
  return (
    <Select label={label} error={error} hint={hint} {...rest}>
      <option value="" disabled>{t('common.selectCountryPlaceholder')}</option>
      {[...LAUNCH_DESTINATIONS, ...extra].map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
    </Select>
  );
}
