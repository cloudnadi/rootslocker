'use client';

import { useEffect, useState } from 'react';
import { COUNTRIES, getCountry } from '@rootslocker/shared';

const KEY = 'rl.country';
const DEFAULT = COUNTRIES.find((c) => c.priority)?.code ?? COUNTRIES[0]!.code;

/** Visitor's selected destination country (per-browser convenience, not account data). */
export function useCountry() {
  const [country, setCountryState] = useState<string>(DEFAULT);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(KEY);
      if (saved && getCountry(saved)) setCountryState(saved);
    } catch {
      /* storage unavailable */
    }
  }, []);
  const setCountry = (code: string) => {
    setCountryState(code);
    try {
      localStorage.setItem(KEY, code);
    } catch {
      /* ignore */
    }
  };
  return { country, setCountry, info: getCountry(country)! };
}
