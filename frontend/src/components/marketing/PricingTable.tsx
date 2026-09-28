'use client';

import { ErrorState, Loading } from '@/components/ui';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';
import { inr } from '@/lib/format';

interface PublicConfig {
  personalShoppingFeePct: number;
  minimumServiceFeeInr: number;
  handlingFeeInr: number;
  packagingFeeInr: number;
  repackFeeInr: number;
  freeStorageDays: number;
  storageFeePerDayInr: number;
  giftLocalDeliveryFeeInr: number;
}

/** Fees are read from admin configuration — never hard-coded in the UI. */
export function PricingTable() {
  const { data: c, error, loading, reload } = useApi<PublicConfig>('/public/config', 'public');
  if (loading) return <Loading />;
  if (error || !c) return <ErrorState error={error} onRetry={reload} />;
  const rows: Array<[string, string]> = [
    [t('pricing.lockerFee'), t('pricing.lockerFeeValue')],
    [t('pricing.serviceFee'), t('pricing.serviceFeeValue', { pct: c.personalShoppingFeePct, min: inr(c.minimumServiceFeeInr) })],
    [t('pricing.handling'), inr(c.handlingFeeInr)],
    [t('pricing.packaging'), inr(c.packagingFeeInr)],
    [t('pricing.repack'), inr(c.repackFeeInr)],
    [t('pricing.storage'), t('pricing.storageValue', { days: c.freeStorageDays, fee: inr(c.storageFeePerDayInr) })],
    [t('pricing.shipping'), t('pricing.shippingValue')],
    [t('pricing.giftLocal'), inr(c.giftLocalDeliveryFeeInr)],
    [t('pricing.giftIntl'), t('pricing.giftIntlValue')],
  ];
  return (
    <div>
      <dl className="divide-y divide-charcoal-900/10 overflow-hidden rounded-3xl border border-charcoal-900/10 bg-white">
        {rows.map(([k, v]) => (
          <div key={k} className="grid gap-1 px-6 py-4 sm:grid-cols-2">
            <dt className="font-semibold">{k}</dt>
            <dd className="text-charcoal-700">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-6 text-sm text-charcoal-600">{t('pricing.note')}</p>
    </div>
  );
}
