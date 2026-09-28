'use client';

import { useEffect, useState } from 'react';
import { DESTINATION_COUNTRIES, getCountry } from '@rootslocker/shared';

const KEY = 'rl.country';

/**
 * Best guess of the visitor's country from browser locales (e.g. "en-GB" → GB, "ja-JP" → JP).
 * Returns '' when nothing matches — callers then ask the visitor instead of assuming a market.
 */
export function detectCountry(): string {
  if (typeof navigator === 'undefined') return '';
  for (const tag of navigator.languages ?? [navigator.language]) {
    const region = tag.split('-')[1]?.toUpperCase();
    if (region && DESTINATION_COUNTRIES.some((c) => c.code === region)) return region;
  }
  return '';
}

/** Visitor's destination country (per-browser convenience, not account data). '' = not chosen yet. */
export function useCountry() {
  const [country, setCountryState] = useState<string>('');
  useEffect(() => {
    let initial = '';
    try {
      const saved = localStorage.getItem(KEY);
      if (saved && getCountry(saved)) initial = saved;
    } catch {
      /* storage unavailable */
    }
    setCountryState(initial || detectCountry());
  }, []);
  const setCountry = (code: string) => {
    setCountryState(code);
    try {
      if (code) localStorage.setItem(KEY, code);
    } catch {
      /* ignore */
    }
  };
  return { country, setCountry, info: country ? getCountry(country) : undefined };
}
