'use client';

import { DESTINATION_COUNTRIES } from '@rootslocker/shared';
import type { SelectHTMLAttributes } from 'react';
import { t } from '@/i18n';
import { Select } from './index';

/** Destination-country picker with an explicit "select" prompt — no market is pre-assumed. */
export function CountrySelect({ label, error, hint, ...rest }: { label: string; error?: string; hint?: string } & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <Select label={label} error={error} hint={hint} {...rest}>
      <option value="" disabled>{t('common.selectCountryPlaceholder')}</option>
      {DESTINATION_COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
    </Select>
  );
}
