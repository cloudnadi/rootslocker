import { useEffect, useState } from 'react';
import { getCountry, visitorCurrency, type CurrencyCode, type UserProfile } from '@rootslocker/shared';
import { api } from './api';
import { authClient } from './auth/client';

/**
 * The currency to show beside INR on public pages: a signed-in customer's preferred currency,
 * otherwise the one inferred from the destination (JP→JPY, US→USD, GB→GBP, CA→CAD, AU→AUD, AE→AED).
 * Public pages have no auth provider, so this asks the customer auth client directly and silently
 * falls back to the destination when nobody is signed in or the profile cannot be read.
 */
export function useVisitorCurrency(destination: string): CurrencyCode | undefined {
  const [preferred, setPreferred] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        if (!(await authClient('customer').currentSession())) return;
        const me = await api<{ profile: UserProfile | null }>('/me');
        if (live && me.profile?.preferredCurrency) setPreferred(me.profile.preferredCurrency);
      } catch {
        /* not signed in, or offline: use the destination's currency */
      }
    })();
    return () => {
      live = false;
    };
  }, []);
  return visitorCurrency({ preferred, destination, fallbackFor: (code) => getCountry(code)?.defaultCurrency });
}
