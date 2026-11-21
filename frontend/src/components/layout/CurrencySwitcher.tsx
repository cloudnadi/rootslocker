'use client';

import { SWITCHER_CURRENCIES, isCurrency } from '@rootslocker/shared';
import { cx } from '@/components/ui';
import { t } from '@/i18n';
import { useDisplayCurrency } from '@/lib/display-currency';

/** Picks the currency shown beside INR on public pages. The choice is remembered on this device. */
export function CurrencySwitcher({ className }: { className?: string }) {
  const { currency, setCurrency } = useDisplayCurrency();
  return (
    <select
      aria-label={t('site.currency.label')}
      data-testid="currency-switcher"
      value={currency}
      onChange={(e) => isCurrency(e.target.value) && setCurrency(e.target.value)}
      className={cx('rounded-full border border-line bg-white px-2 py-2 text-sm xl:px-3 font-semibold text-charcoal-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy-800', className)}
    >
      {SWITCHER_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
    </select>
  );
}
