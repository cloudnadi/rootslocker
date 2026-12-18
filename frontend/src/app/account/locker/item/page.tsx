'use client';

import { useDocumentTitle } from '@/lib/page-title';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { StorageBadge } from '@/components/account/StorageBadge';
import type { CustomerItem } from '@/components/account/types';
import { Alert, Breadcrumb, Button, Card, DefinitionList, ErrorState, Loading, PageHeader, StatusBadge } from '@/components/ui';
import { NextActionPanel, RestrictionNotice, stateOf } from '@/components/ui/workflow';
import { SavedShipCheck } from '@/components/ship-check/ItemShipCheck';
import { courierTrackingUrl, findCourier } from '@rootslocker/shared';
import { usePublicConfig } from '@/lib/public-config';
import { t } from '@/i18n';
import { api, useApi } from '@/lib/api';
import { date, dims, money, shortId, weight } from '@/lib/format';
import { RawImage } from '@/components/ui/RawImage';

/** The courier's name from the master list, with a tracking link when the courier has a tracking page. */
function CourierValue({ value, tracking }: { value: string; tracking?: string }) {
  const { config } = usePublicConfig();
  const courier = findCourier(config.couriers, value);
  const link = courierTrackingUrl(courier, tracking);
  return (
    <span className="flex flex-wrap items-center gap-2">
      {courier?.name ?? value}
      {link && <a href={link} target="_blank" rel="noopener noreferrer" className="font-semibold text-navy-800 underline underline-offset-2">{t('locker.package.trackWith', { courier: courier!.name })}</a>}
    </span>
  );
}

/** The "Shipping eligibility" field: plain words for each state ("Check pending" is not a restriction). */
function eligibilityLabel(i: CustomerItem): string {
  const state = stateOf(i.restrictions);
  if (state === 'PENDING') return t('restriction.pendingShort');
  if (state === 'RESTRICTED') return i.restrictions.canProceed ? t('restriction.badge') : t('status.eligibility.NOT_ALLOWED');
  return t('restriction.eligible');
}

function ItemDetail() {
  const id = useSearchParams().get('id');
  const item = useApi<CustomerItem>(id ? `/me/locker/items/${id}` : null);
  useDocumentTitle(item.data?.productName);
  const photos = useApi<{ items: { id: string; kind: string; url: string }[] }>(id ? `/me/locker/items/${id}/photos` : null);
  if (item.loading) return <Loading />;
  if (item.error || !item.data) return <ErrorState error={item.error} onRetry={item.reload} />;
  const i = item.data;
  const d = i.display;
  const f = 'locker.fields';
  // A short reference people recognise (their order reference), with the long ID kept secondary.
  const reference = i.orderReference || shortId(i.id);
  // Registered by our team for a pickup we arranged.
  const pickup = i.source === 'STAFF_REGISTERED';
  return (
    <>
      <Breadcrumb items={[{ label: t('locker.title'), href: '/account/locker/' }, { label: i.productName }]} />
      <PageHeader title={i.productName} />
      <p className="-mt-4 mb-6 text-sm text-charcoal-600" data-testid="item-reference">
        <span className="text-xs font-bold uppercase tracking-widest text-accent-700">{t(`${f}.reference`)}</span>{' '}
        <span className="font-mono text-lg font-bold text-charcoal-900">{reference}</span>
      </p>
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          {i.customerActionRequired && (
            <Alert tone="warning" title={t('locker.actionFromTeam')}>
              <p className="whitespace-pre-line">{i.customerActionRequired}</p>
              {/* The answer goes to the team as a support ticket linked to this item. */}
              <Link href={`/account/support/new/?item=${encodeURIComponent(i.id)}&ref=${encodeURIComponent(reference)}&name=${encodeURIComponent(i.productName)}&about=reply`} className="mt-2 inline-block font-semibold text-navy-800 underline underline-offset-2" data-testid="action-reply">
                {t('locker.actionReply')}
              </Link>
            </Alert>
          )}
          {pickup && i.status === 'EXPECTED' && <div data-testid="item-pickup"><Alert tone="info" title={t('locker.pickupTitle')}>{t('locker.pickupBody', { ref: i.pickupRef ?? '—' })}</Alert></div>}
          <Card>
            <DefinitionList
              rows={[
                [t(`${f}.seller`), i.seller],
                ...(pickup && i.pickupRef ? ([[t('locker.pickupRef'), i.pickupRef]] as Array<[string, React.ReactNode]>) : []),
                [t(`${f}.orderReference`), i.orderReference],
                [t(`${f}.trackingNumber`), i.trackingNumber],
                ...(i.courier ? ([[t(`${f}.courier`), <CourierValue key="courier" value={i.courier} tracking={i.trackingNumber} />]] as Array<[string, React.ReactNode]>) : []),
                ...(i.invoiceKey ? ([[t(`${f}.invoice`), <button key="invoice" type="button" className="font-semibold text-navy-800 underline underline-offset-2" onClick={async () => { const r = await api<{ url: string }>(`/me/locker/items/${i.id}/invoice`); window.open(r.url, '_blank', 'noopener,noreferrer'); }}>{t('locker.package.invoiceView')}</button>]] as Array<[string, React.ReactNode]>) : []),
                [t(`${f}.receivedAt`), date(i.receivedAt)],
                [t(`${f}.weight`), weight(i.weightGrams)],
                [t(`${f}.dimensions`), dims(i.dimensions)],
                [t(`${f}.condition`), i.condition ? t(`status.condition.${i.condition}`) : '—'],
                ...(d.group === 'ready' ? ([[t(`${f}.storageDeadline`), <span key="deadline" className="flex flex-wrap items-center gap-2">{date(i.storageDeadline)} <StorageBadge deadline={i.storageDeadline} /></span>]] as Array<[string, React.ReactNode]>) : []),
                [t(`${f}.declaredValue`), money(i.declaredValue)],
                ...(d.shipment
                  ? ([[t(`${f}.shipment`), (
                      <span key="shipment" className="flex flex-wrap items-center gap-2" data-testid="item-shipment">
                        <Link href={`/account/shipments/view/?id=${d.shipment.id}`} className="font-semibold underline">{d.shipment.shipmentNumber}</Link>
                        <StatusBadge entity="shipment" status={d.shipment.status} itemCount={d.shipment.itemCount} />
                        <span className="text-xs text-charcoal-600">{t(`${f}.shipmentHint`)}</span>
                      </span>
                    )]] as Array<[string, React.ReactNode]>)
                  : []),
                [t(`${f}.eligibility`), eligibilityLabel(i)],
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
                      <RawImage src={p.url} alt={`${i.productName} — ${p.kind.toLowerCase()}`} className="aspect-square w-full object-cover" />
                    </a>
                    <p className="mt-1 text-xs capitalize text-charcoal-600">{p.kind.toLowerCase()}</p>
                  </li>
                ))}
              </ul>
            ) : (
              i.receivedAt && i.status !== 'RECEIVED' ? (
                // Past "received" and still no photos: say so plainly and make it one click to ask us.
                <div className="text-sm text-charcoal-600" data-testid="no-photos">
                  <p className="font-semibold text-charcoal-900">{t('locker.noPhotosMissing')}</p>
                  <p className="mt-1">
                    <Link href={`/account/support/new/?item=${encodeURIComponent(i.id)}&ref=${encodeURIComponent(reference)}&name=${encodeURIComponent(i.productName)}`} className="font-semibold text-navy-800 underline underline-offset-2" data-testid="no-photos-support">{t('locker.noPhotosContact', { ref: reference })}</Link>
                  </p>
                </div>
              ) : i.receivedAt ? (
                <div className="text-sm text-charcoal-600" data-testid="no-photos">
                  <p className="font-semibold text-charcoal-900">{t('locker.noPhotosReceived')}</p>
                  <p className="mt-1">{t('locker.noPhotosReceivedHint')}</p>
                </div>
              ) : (
                <p className="text-sm text-charcoal-600" data-testid="no-photos">{t('locker.noPhotos')}</p>
              )
            )}
          </Card>
        </div>
        <div className="space-y-4">
          <NextActionPanel entity={d.entity} status={d.status} nextKey={d.nextAction.key} mustAct={d.nextAction.customerMustAct}>
            {i.status === 'EXPECTED' && pickup && (
              // A pickup our team arranged: the customer asks us rather than cancelling it themselves.
              <Link href={`/account/support/new/?item=${encodeURIComponent(i.id)}&ref=${encodeURIComponent(reference)}&name=${encodeURIComponent(i.productName)}`} className="font-semibold text-navy-800 underline underline-offset-2" data-testid="pickup-contact">
                {t('locker.pickupChange')}
              </Link>
            )}
            {i.status === 'EXPECTED' && !pickup && (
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
