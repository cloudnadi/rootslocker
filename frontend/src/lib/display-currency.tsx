'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { approxFromInr, currencyForLocale, formatMoney, isCurrency, SWITCHER_CURRENCIES, type CurrencyCode, type UserProfile } from '@rootslocker/shared';
import { t } from '@/i18n';
import { api } from './api';
import { authClient } from './auth/client';
import { date } from './format';
import { usePublicConfig } from './public-config';

const STORAGE_KEY = 'rl.currency';

interface DisplayCurrency {
  /** The currency chosen for display beside INR ('INR' = show rupees only). */
  currency: CurrencyCode;
  setCurrency: (c: CurrencyCode) => void;
  /** Approximate text for an INR amount in paise ("≈ ¥1,234"), or undefined when INR is chosen or no rate exists. */
  approx: (paise: number) => string | undefined;
  /** When the exchange rates were last updated (ISO), if known. */
  asOf?: string;
}

const Ctx = createContext<DisplayCurrency | null>(null);

function stored(): CurrencyCode | undefined {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    return isCurrency(v) && SWITCHER_CURRENCIES.includes(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The currency shown beside INR on public pages. Order: the visitor's saved choice, then the signed-in
 * customer's preferred currency, then the browser locale, then INR (nothing extra). INR is always the
 * billed amount, so everything else is labelled as approximate.
 */
export function DisplayCurrencyProvider({ children }: { children: ReactNode }) {
  const { config } = usePublicConfig();
  const [currency, setState] = useState<CurrencyCode>('INR');

  useEffect(() => {
    const saved = stored();
    if (saved) return setState(saved);
    setState(currencyForLocale(navigator.languages?.[0] ?? navigator.language));
    let live = true;
    (async () => {
      try {
        if (!(await authClient('customer').currentSession())) return;
        const me = await api<{ profile: UserProfile | null }>('/me');
        const pref = me.profile?.preferredCurrency;
        if (live && isCurrency(pref) && SWITCHER_CURRENCIES.includes(pref) && !stored()) setState(pref);
      } catch {
        /* signed out or offline: keep the locale default */
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const setCurrency = useCallback((c: CurrencyCode) => {
    setState(c);
    try {
      window.localStorage.setItem(STORAGE_KEY, c);
    } catch {
      /* private mode: the choice lasts for this page view only */
    }
  }, []);

  const value = useMemo<DisplayCurrency>(
    () => ({
      currency,
      setCurrency,
      asOf: config.exchangeRatesUpdatedAt,
      approx: (paise) => {
        if (currency === 'INR') return undefined;
        const m = approxFromInr(paise, currency, config.exchangeRates);
        return m ? `≈ ${formatMoney(m)}` : undefined;
      },
    }),
    [currency, setCurrency, config.exchangeRates, config.exchangeRatesUpdatedAt],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const NOOP: DisplayCurrency = { currency: 'INR', setCurrency: () => undefined, approx: () => undefined };
export const useDisplayCurrency = () => useContext(Ctx) ?? NOOP;

/** "approx., rate as of 4 Nov 2026" (or without the date when the rate date is unknown). */
export function approxLabel(asOf?: string) {
  return asOf ? t('site.currency.approx', { date: date(asOf) }) : t('site.currency.approxNoDate');
}
