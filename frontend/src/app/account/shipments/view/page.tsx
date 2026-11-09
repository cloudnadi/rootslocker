'use client';

import { BilledMoney } from '@/components/account/BilledMoney';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import type { ShipmentDetail } from '@/components/account/types';
import { Alert, Card, DefinitionList, ErrorState, LinkButton, Loading, PageHeader, StatusBadge } from '@/components/ui';
import { MilestoneTimeline, NextActionPanel } from '@/components/ui/workflow';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';
import { date, dims, inr, money, weight } from '@/lib/format';



function ShipmentView() {
  const params = useSearchParams();
  const id = params.get('id');
  const { data: s, error, loading, reload } = useApi<ShipmentDetail>(id ? `/me/shipments/${id}` : null);
  if (loading) return <Loading />;
  if (error || !s) return <ErrorState error={error} onRetry={reload} />;
  const d = s.destinationAddress;
  return (
    <>
      <PageHeader title={`${t('shipments.number')} ${s.shipmentNumber}`} intro={`${d.city}, ${d.country}`} />
      {params.get('created') && <div className="mb-6"><Alert tone="success">{t('shipments.submitted', { ref: s.shipmentNumber })}</Alert></div>}
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card>
            <DefinitionList
              rows={[
                [t('shipments.carrier'), s.carrierName ?? s.carrierCode ?? <span className="text-charcoal-600">{t('shipments.pending.carrier')}</span>],
                [t('shipments.service'), s.serviceLevelName ?? s.serviceLevel ?? <span className="text-charcoal-600">{t('shipments.pending.service')}</span>],
                [t('shipments.eta'), s.estimatedDeliveryDays ? t('shipments.etaValue', s.estimatedDeliveryDays) : <span className="text-charcoal-600">{t('shipments.pending.eta')}</span>],
                [
                  t(`shipments.priceLabel.${s.price?.kind ?? 'ESTIMATED'}`),
                  s.price ? (
                    <span data-testid="shipment-price">
                      <span className="font-semibold"><BilledMoney amount={s.price.amount} /></span>
                      {s.price.kind === 'PAID' && s.price.paidAt && <span className="text-charcoal-600"> · {t('shipments.paidOn', { date: date(s.price.paidAt, true) })}</span>}
                      {s.price.kind === 'ESTIMATED' && <span className="text-charcoal-600"> ({t('quotations.estimated')})</span>}
                    </span>
                  ) : undefined,
                ],
                [
                  t('shipments.tracking'),
                  s.trackingNumber ? (
                    <span data-testid="shipment-tracking">
                      {s.trackingUrl ? <a className="font-mono text-accent-700 underline" href={s.trackingUrl} target="_blank" rel="noopener noreferrer">{s.trackingNumber}</a> : <span className="font-mono">{s.trackingNumber}</span>}
                      {s.carrierName && <span className="text-charcoal-600"> · {s.carrierName}</span>}
                      {s.carrierCode === 'INDIA_POST' && <span className="mt-0.5 block text-xs text-charcoal-600">{t('shipments.indiaPostHint')}</span>}
                    </span>
                  ) : undefined,
                ],
                [t('shipments.yourChoices'), [s.servicePreference && t(`shipments.servicePreferenceOptions.${s.servicePreference}`), s.repackRequested && repackSummary(s), s.insuranceInterest && t('shipments.insuranceChosen')].filter(Boolean).join(' · ') || undefined],
                [t('shipments.destination'), `${d.name}, ${d.line1}, ${d.city} ${d.postalCode}, ${d.country}`],
                [t('shipments.totalWeight'), weight(s.packedWeightGrams ?? s.totalWeightGrams)],
                [t('shipments.estimatedDimensions'), s.packedDimensions ? dims(s.packedDimensions) : <span className="text-charcoal-600">{t('shipments.pending.dimensions')}</span>],
              ]}
            />
          </Card>
          <Card>
            <h2 className="mb-3 font-bold">{t('shipments.items')}</h2>
            <ul className="divide-y divide-charcoal-900/5 text-sm">
              {s.items.map((i) => (
                <li key={i.id} className="flex justify-between py-2">
                  <Link href={`/account/locker/item/?id=${i.id}`} className="underline">{i.productName}</Link>
                  <span>{weight(i.weightGrams)}</span>
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <h2 className="mb-3 font-bold">{t('shipments.history')}</h2>
            <ul className="space-y-3 text-sm">
              {s.events.map((e) => (
                <li key={e.id} className="flex flex-wrap justify-between gap-2 border-b border-charcoal-900/5 pb-2">
                  <span><StatusBadge entity="shipment" status={e.status} /> <span className="ml-2">{e.description}</span>{e.location && <span className="text-charcoal-600"> · {e.location}</span>}</span>
                  <time className="text-charcoal-600" dateTime={e.occurredAt}>{date(e.occurredAt, true)}</time>
                </li>
              ))}
            </ul>
          </Card>
        </div>
        <div className="space-y-6">
          <NextActionPanel entity="shipment" status={s.status} nextKey={s.nextAction.key} mustAct={s.nextAction.customerMustAct}>
            {s.status === 'QUOTATION_PENDING' && s.activeQuotationId && <LinkButton variant="accent" href={`/account/quotations/view/?id=${s.activeQuotationId}`}>{t('quotations.approvePay')}</LinkButton>}
            {s.status === 'PAYMENT_PENDING' && <LinkButton variant="accent" href="/account/payments/">{t('account.nav.payments')}</LinkButton>}
          </NextActionPanel>
          <Card>
            <h2 className="mb-4 font-bold">{t('shipments.timeline')}</h2>
            <MilestoneTimeline timeline={s.timeline} />
          </Card>
        </div>
      </div>
    </>
  );
}

/** "Repacking: Remove seller boxes, Extra protection for 2 fragile items (estimated ₹549)". */
function repackSummary(s: ShipmentDetail): string {
  const o = s.repackOptions;
  if (!o) return t('shipments.repackChosen');
  const parts = [o.removeSellerBoxes && t('shipments.repackChoice.REMOVE_SELLER_BOXES'), o.fragileItemIds.length > 0 && t('shipments.repackChoice.FRAGILE_PROTECTION', { count: o.fragileItemIds.length }), o.giftPreparation && t('shipments.repackChoice.GIFT_PREPARATION')].filter(Boolean);
  return `${t('shipments.repackChoicesLabel')}: ${parts.join(', ')} (${t('shipments.repackEstimate', { fee: inr(o.estimatedFeeInr) })})`;
}

export default function Page() {
  return <Suspense fallback={<Loading />}><ShipmentView /></Suspense>;
}
