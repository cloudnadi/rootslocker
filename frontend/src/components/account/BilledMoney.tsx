'use client';

import { approxFromInr, formatMoney, isCurrency, type CurrencyCode, type Money, type UserProfile } from '@rootslocker/shared';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { usePublicConfig } from '@/lib/public-config';

let preferred: Promise<CurrencyCode | undefined> | undefined;
/** The signed-in customer's own currency (one request per page load, shared by every amount). */
function usePreferredCurrency() {
  const [currency, setCurrency] = useState<CurrencyCode>();
  useEffect(() => {
    let live = true;
    preferred ??= api<{ profile: UserProfile | null }>('/me').then((me) => (isCurrency(me.profile?.preferredCurrency) ? me.profile.preferredCurrency : undefined)).catch(() => {
      preferred = undefined;
      return undefined;
    });
    void preferred.then((c) => live && setCurrency(c));
    return () => {
      live = false;
    };
  }, []);
  return currency;
}

/**
 * What a customer is billed. The INR amount is always the main figure; when the customer's own
 * currency is not INR, an approximation follows ("₹33,000 ≈ JP¥59,000"). Same rule on quotations,
 * payments and shipments.
 */
export function BilledMoney({ amount }: { amount: Money }) {
  const { config } = usePublicConfig();
  const own = usePreferredCurrency();
  const approx = amount.currency === 'INR' && own && own !== 'INR' ? approxFromInr(amount.amount, own, config.exchangeRates) : undefined;
  return (
    <>
      {formatMoney(amount)}
      {approx && <span className="ml-2 text-sm font-normal text-charcoal-600" data-testid="billed-approx">≈ {formatMoney(approx)}</span>}
    </>
  );
}
