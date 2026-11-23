'use client';

import { SUPPORTED_DESTINATION_CODES, getCountry, groupDestinations } from '@rootslocker/shared';
import type { ReactNode, SelectHTMLAttributes } from 'react';
import { t } from '@/i18n';
import { Select } from './index';

/** Destination-country picker (the countries we ship to) with an explicit "select" prompt — no market is pre-assumed. */
/**
 * `residence`: the customer's country of residence. India is offered too, so family members in India can sign up to
 * send parcels and gifts abroad; India is never a shipping destination.
 */
export function CountrySelect({ label, error, hint, optional, residence = false, ...rest }: { label: string; error?: string; hint?: ReactNode; optional?: boolean; residence?: boolean } & SelectHTMLAttributes<HTMLSelectElement>) {
  // An existing customer whose country is not a launch destination keeps seeing it, so saving never silently changes it.
  // The countries we ship to: the same list as the calculator, footer and FAQ (the shared destination list), A–Z.
  const { europe, other } = groupDestinations(SUPPORTED_DESTINATION_CODES);
  const india = residence ? getCountry('IN') : undefined;
  const destinations = [...europe, ...other, ...(india ? [india] : [])].sort((a, b) => a.name.localeCompare(b.name, 'en'));
  const chosen = rest.value ?? rest.defaultValue;
  const current = typeof chosen === 'string' ? getCountry(chosen) : undefined;
  const extra = current && !destinations.some((c) => c.code === current.code) ? [current] : [];
  return (
    <Select label={label} error={error} hint={hint} optional={optional} {...rest}>
      <option value="" disabled>{t('common.selectCountryPlaceholder')}</option>
      {[...destinations, ...extra].map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
    </Select>
  );
}
