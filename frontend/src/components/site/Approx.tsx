'use client';

import type { ReactNode } from 'react';
import { CurrencySwitcher } from '@/components/layout/CurrencySwitcher';
import { t } from '@/i18n';
import { approxLabel, useDisplayCurrency } from '@/lib/display-currency';

/** "≈ ¥1,234" beside an INR amount (paise), in the visitor's chosen currency. Renders nothing when INR is chosen. */
export function Approx({ paise, maxPaise }: { paise: number; maxPaise?: number }) {
  const { approx } = useDisplayCurrency();
  const low = approx(paise);
  if (!low) return null;
  const high = maxPaise !== undefined && maxPaise !== paise ? approx(maxPaise) : undefined;
  return (
    <span data-testid="approx" className="ml-1.5 whitespace-nowrap text-xs font-normal text-muted">
      {high ? `${low}–${high.replace('≈ ', '')}` : low}
    </span>
  );
}

/** An INR amount followed by its approximate conversion. */
export function WithApprox({ paise, children }: { paise: number; children: ReactNode }) {
  return (
    <>
      {children}
      <Approx paise={paise} />
    </>
  );
}

/** The "approx., rate as of <date>" explanation, shown only while a non-INR currency is selected. */
export function CurrencyNote({ className }: { className?: string }) {
  const { currency, asOf } = useDisplayCurrency();
  if (currency === 'INR') return null;
  return (
    <p data-testid="currency-note" className={className ?? 'text-xs text-muted'}>
      {t('site.currency.note', { currency, approx: approxLabel(asOf) })}
    </p>
  );
}

/** "Currency: [INR ▾]" with the explanation, for pages that show prices. */
export function CurrencyControl() {
  return (
    <div className="mt-6 flex flex-wrap items-center gap-3">
      <span className="text-sm font-medium text-charcoal-800">{t('site.currency.label')}</span>
      <CurrencySwitcher />
      <CurrencyNote />
    </div>
  );
}
