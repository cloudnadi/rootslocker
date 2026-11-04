'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import type { CustomerItem } from '@/components/account/types';
import type { ShipmentStatus } from '@rootslocker/shared';
import { Alert, Button, Card, DefinitionList, ErrorState, Loading, PageHeader, StatusBadge } from '@/components/ui';
import { NextActionPanel, RestrictionNotice } from '@/components/ui/workflow';
import { SavedShipCheck } from '@/components/ship-check/ItemShipCheck';
import { t } from '@/i18n';
import { api, useApi } from '@/lib/api';
import { date, dims, money, weight } from '@/lib/format';

function ItemDetail() {
  const id = useSearchParams().get('id');
  const item = useApi<CustomerItem>(id ? `/me/locker/items/${id}` : null);
  const photos = useApi<{ items: { id: string; kind: string; url: string }[] }>(id ? `/me/locker/items/${id}/photos` : null);
  // The shipment this item is part of, so its status is shown next to the item's own.
  const shipment = useApi<{ id: string; shipmentNumber: string; status: ShipmentStatus }>(item.data?.shipmentId ? `/me/shipments/${item.data.shipmentId}` : null);
  if (item.loading) return <Loading />;
  if (item.error || !item.data) return <ErrorState error={item.error} onRetry={item.reload} />;
  const i = item.data;
  const f = 'locker.fields';
  return (
    <>
      <PageHeader title={i.productName} intro={`${t(`${f}.itemId`)}: ${i.id}`} />
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          {i.customerActionRequired && <Alert tone="warning" title={t('locker.actionFromTeam')}>{i.customerActionRequired}</Alert>}
          <Card>
            <DefinitionList
              rows={[
                [t(`${f}.seller`), i.seller],
                [t(`${f}.orderReference`), i.orderReference],
                [t(`${f}.trackingNumber`), i.trackingNumber],
                [t(`${f}.receivedAt`), date(i.receivedAt)],
                [t(`${f}.weight`), weight(i.weightGrams)],
                [t(`${f}.dimensions`), dims(i.dimensions)],
                [t(`${f}.condition`), i.condition ? t(`status.condition.${i.condition}`) : '—'],
                [t(`${f}.storageDeadline`), date(i.storageDeadline)],
                [t(`${f}.declaredValue`), money(i.declaredValue)],
                ...(i.shipmentId
                  ? ([[t(`${f}.shipment`), shipment.data ? (
                      <span className="flex flex-wrap items-center gap-2" data-testid="item-shipment">
                        <Link href={`/account/shipments/view/?id=${shipment.data.id}`} className="font-semibold underline">{shipment.data.shipmentNumber}</Link>
                        <StatusBadge entity="shipment" status={shipment.data.status} />
                        <span className="text-xs text-charcoal-600">{t(`${f}.shipmentHint`)}</span>
                      </span>
                    ) : '—']] as Array<[string, React.ReactNode]>)
                  : []),
                [t(`${f}.eligibility`), t(`status.eligibility.${i.restrictions.canProceed ? i.shippingEligibility : 'NOT_ALLOWED'}`)],
              ]}
            />
          </Card>
          <RestrictionNotice restrictions={i.restrictions} />
          {i.shipCheck && <Card><h2 className="mb-3 font-bold">{t('site.nav.shipCheck')}</h2><SavedShipCheck check={i.shipCheck} /></Card>}
          <Card>
            <h2 className="mb-4 font-bold">{t(`${f}.photos`)}</h2>
            {photos.data?.items.length ? (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {photos.data.items.map((p) => (
                  <li key={p.id}>
                    <a href={p.url} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-xl border border-charcoal-900/10">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.url} alt={`${i.productName} — ${p.kind.toLowerCase()}`} className="aspect-square w-full object-cover" />
                    </a>
                    <p className="mt-1 text-xs capitalize text-charcoal-600">{p.kind.toLowerCase()}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-charcoal-600">{t('locker.noPhotos')}</p>
            )}
          </Card>
        </div>
        <div className="space-y-4">
          <NextActionPanel entity="lockerItem" status={i.status} nextKey={i.nextAction.key} mustAct={i.nextAction.customerMustAct}>
            {i.status === 'EXPECTED' && (
              <Button variant="secondary" onClick={async () => { await api(`/me/packages/${i.id}/cancel`, { body: {} }); void item.reload(); }}>
                {t('locker.cancelExpected')}
              </Button>
            )}
          </NextActionPanel>
        </div>
      </div>
    </>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><ItemDetail /></Suspense>;
}
