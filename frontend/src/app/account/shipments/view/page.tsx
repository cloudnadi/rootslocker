'use client';

import { useDocumentTitle } from '@/lib/page-title';
import { BilledMoney } from '@/components/account/BilledMoney';
import { ShipmentTimeline } from '@/components/account/ShipmentTimeline';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import type { ShipmentDetail } from '@/components/account/types';
import { RelatedPayment } from '@/components/account/RelatedPayment';
import { Alert, Card, DefinitionList, ErrorState, LinkButton, Loading, PageHeader, StatusBadge } from '@/components/ui';
import { NextActionPanel } from '@/components/ui/workflow';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';
import { date, dims, inr, money, weight } from '@/lib/format';



/**
 * The weights add up for the customer: what the items weigh, and (once packed) the packed weight, which includes
 * packaging, so a 1 kg item in a 2 kg parcel is explained instead of looking like a mistake.
 */
function weightRows(s: ShipmentDetail): Array<[string, string | undefined]> {
  const known = s.items.every((i) => i.weightGrams !== undefined);
  const itemsGrams = known ? s.items.reduce((sum, i) => sum + (i.weightGrams ?? 0), 0) : s.totalWeightGrams;
  if (s.packedWeightGrams && s.packedWeightGrams !== itemsGrams) {
    return [
      [t(s.items.length === 1 ? 'shipments.itemWeight' : 'shipments.itemsWeight'), weight(itemsGrams)],
      [t('shipments.packedWeight'), weight(s.packedWeightGrams)],
    ];
  }
  return [[t('shipments.totalWeight'), weight(s.packedWeightGrams ?? itemsGrams)]];
}

function ShipmentView() {
  const params = useSearchParams();
  const id = params.get('id');
  const { data: s, error, loading, reload } = useApi<ShipmentDetail>(id ? `/me/shipments/${id}` : null);
  useDocumentTitle(s ? `Shipment ${s.shipmentNumber}` : undefined);
  if (loading) return <Loading />;
  if (error || !s) return <ErrorState error={error} onRetry={reload} />;
  const d = s.destinationAddress;
  return (
    <>
      <PageHeader title={`${t('shipments.number')} ${s.shipmentNumber}`} intro={`${d.city}, ${d.country}`} />
      <RelatedPayment subjectType="SHIPMENT" subjectId={s.id} />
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
                ...weightRows(s),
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
        </div>
        <div className="space-y-6">
          <NextActionPanel entity="shipment" itemCount={s.items.length} status={s.status} nextKey={s.nextAction.key} mustAct={s.nextAction.customerMustAct}>
            {s.status === 'QUOTATION_PENDING' && s.activeQuotationId && <LinkButton variant="accent" href={`/account/quotations/view/?id=${s.activeQuotationId}`}>{t('quotations.approvePay')}</LinkButton>}
            {s.status === 'PAYMENT_PENDING' && <LinkButton variant="accent" href="/account/payments/">{t('account.nav.payments')}</LinkButton>}
          </NextActionPanel>
          <Card>
            <h2 className="mb-4 font-bold">{t('shipments.timeline')}</h2>
            <ShipmentTimeline events={s.events} itemCount={s.items.length} />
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
