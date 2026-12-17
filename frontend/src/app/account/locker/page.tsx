'use client';

import Link from 'next/link';
import { SUPPORT_CONTACT } from '@rootslocker/shared';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { StorageBadge } from '@/components/account/StorageBadge';
import type { CustomerItem, LockerResponse } from '@/components/account/types';
import { Alert, Badge, Button, Card, CopyButton, EmptyState, ErrorState, LinkButton, Loading, PageHeader, StatusBadge, cx } from '@/components/ui';
import { EligibilityBadge, restrictionReasonText } from '@/components/ui/workflow';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';
import { usePublishHeight } from '@/lib/floating-ui';
import { date, inrShort, weight } from '@/lib/format';
import { usePublicConfig } from '@/lib/public-config';
import { whatsappHref } from '@/lib/site';

function ItemCard({ i, checked, onToggle }: { i: CustomerItem; checked?: boolean; onToggle?: () => void }) {
  const d = i.display;
  const selectable = d.group === 'ready' && i.restrictions.canProceed;
  return (
    <li className={cx('rounded-2xl border bg-white p-5 shadow-card', checked ? 'border-accent-500 ring-2 ring-accent-300' : 'border-charcoal-900/10')} data-testid={`locker-item-${d.group}`}>
      <div className="flex items-start gap-3">
        {selectable && onToggle && (
          <input type="checkbox" className="mt-1 h-5 w-5 accent-charcoal-900" checked={!!checked} onChange={onToggle} aria-label={i.productName} />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge entity={d.entity} status={d.status} />
            {i.customerActionRequired && <Badge tone="accent">{t('common.actionRequired')}</Badge>}
            {d.group === 'ready' && <StorageBadge deadline={i.storageDeadline} />}
            <EligibilityBadge restrictions={i.restrictions} />
            {i.source === 'STAFF_REGISTERED' && d.group !== 'history' && <Badge tone="blue">{t('locker.pickupBadge')}</Badge>}
          </div>
          <h3 className="mt-2 font-bold">
            <Link href={`/account/locker/item/?id=${i.id}`} className="hover:underline">{i.productName}</Link>
          </h3>
          <p className="text-sm text-charcoal-600">{[i.seller, i.receivedAt ? date(i.receivedAt) : i.expectedDeliveryDate && `${t('locker.fields.expectedDeliveryDate')}: ${date(i.expectedDeliveryDate)}`].filter(Boolean).join(' · ')}</p>
          <p className="mt-2 text-sm">
            {weight(i.weightGrams)}
            {/* Storage runs only while the item waits in the locker: not once it is in a shipment or has shipped. */}
            {d.group === 'ready' && i.storageDeadline && <span className="text-charcoal-600"> · {t('locker.fields.storageDeadline')} {date(i.storageDeadline)}</span>}
          </p>
          {d.shipment && (
            <p className="mt-1 text-sm">
              <Link href={`/account/shipments/view/?id=${d.shipment.id}`} className="font-semibold text-navy-800 underline underline-offset-2" data-testid="item-shipment-link">{t('locker.inShipment', { number: d.shipment.shipmentNumber })}</Link>
            </p>
          )}
          <p className="mt-2 text-sm font-semibold text-charcoal-800">{t('common.next')}: {t(d.nextAction.key)}</p>
          {restrictionReasonText(i.restrictions) && (
            <p className="mt-1 text-sm text-earth-clay" data-testid="restriction-reason">{restrictionReasonText(i.restrictions)}</p>
          )}
          {d.group === 'ready' && !i.restrictions.canProceed && <p className="mt-1 text-sm text-earth-clay">{t('restriction.blocked')}</p>}
        </div>
      </div>
    </li>
  );
}

function Locker() {
  const router = useRouter();
  const shipMode = useSearchParams().get('ship') === '1';
  const locker = useApi<LockerResponse>('/me/locker');
  const items = useApi<{ items: CustomerItem[] }>('/me/locker/items');
  const { config } = usePublicConfig();
  const [selected, setSelected] = useState<string[]>([]);
  const readyHeading = useRef<HTMLHeadingElement>(null);

  // Arriving from "Request shipping" (?ship=1): bring the ready list into view and explain what to do.
  useEffect(() => {
    // The heading only exists once the list has finished loading, so wait for that, not just for the data.
    if (!(shipMode && items.data && !items.loading)) return;
    // A moment later, so the browser's own focus handling after a page change (when the list is already cached)
    // cannot take the focus back.
    const timer = window.setTimeout(() => {
      readyHeading.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      readyHeading.current?.focus({ preventScroll: true });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [shipMode, items.data, items.loading]);

  if (locker.loading) return <Loading />;
  if (locker.error || !locker.data) return <ErrorState error={locker.error} onRetry={locker.reload} />;
  const a = locker.data.address;
  const addressText = [a.recipient, a.line1, a.line2, `${a.city}, ${a.state} ${a.pin}`, a.country, a.phone].filter(Boolean).join('\n');

  const all = items.data?.items ?? [];
  const ready = all.filter((i) => i.display.group === 'ready');
  const selectable = ready.filter((i) => i.restrictions.canProceed);
  const progress = all.filter((i) => i.display.group === 'progress');
  const history = all.filter((i) => i.display.group === 'history');
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const allSelected = selectable.length > 0 && selectable.every((i) => selected.includes(i.id));
  const chosen = selectable.filter((i) => selected.includes(i.id));
  const chosenWeight = chosen.reduce((sum, i) => sum + (i.weightGrams ?? 0), 0);

  return (
    <>
      <PageHeader title={t('locker.title')} actions={<LinkButton href="/account/packages/new/" variant="secondary">{t('locker.expectPackage')}</LinkButton>} />
      <Card className="bg-navy-800 text-mist-100">
        <div className="grid gap-6 md:grid-cols-[1fr_auto] md:items-start">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-accent-400">{t('locker.lockerId')}</p>
            <p className="font-mono text-3xl font-bold text-mist-50" data-testid="locker-id">{a.lockerId}</p>
            <h2 className="mt-6 text-xs font-bold uppercase tracking-widest text-accent-400">{t('locker.address')}</h2>
            <dl className="mt-2 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
              <div><dt className="text-mist-300">{t('locker.recipient')}</dt><dd className="font-semibold">{a.recipient}</dd></div>
              <div><dt className="text-mist-300">{t('profile.addressFields.line1')}</dt><dd className="font-semibold">{a.line1}{a.line2 ? `, ${a.line2}` : ''}, {a.city}</dd></div>
              <div><dt className="text-mist-300">{t('locker.pin')}</dt><dd className="font-semibold">{a.pin}</dd></div>
              <div><dt className="text-mist-300">{t('locker.state')}</dt><dd className="font-semibold">{a.state}</dd></div>
              <div><dt className="text-mist-300">{t('locker.country')}</dt><dd className="font-semibold">{a.country}</dd></div>
              <div><dt className="text-mist-300">{t('locker.hubPhone')}</dt><dd className="font-semibold">{a.phone}</dd></div>
            </dl>
            <p className="mt-2 text-xs text-mist-300" data-testid="hub-phone-note">
              {t('locker.hubPhoneNote')}{' '}
              <a className="font-semibold text-mist-50 underline" href={whatsappHref(SUPPORT_CONTACT.whatsappNumber, t('site.trust.whatsappMessage'))} target="_blank" rel="noopener noreferrer">{SUPPORT_CONTACT.phoneDisplay}</a>.
            </p>
            <p className="mt-4 text-xs text-mist-300">{t('locker.addressHint')}</p>
          </div>
          <div className="flex flex-col gap-2 [&_button]:bg-mist-50">
            <CopyButton value={addressText} label={t('locker.copyAddress')} />
            <CopyButton value={a.lockerId} label={t('locker.copyLockerId')} />
          </div>
        </div>
      </Card>

      {items.loading ? <div className="mt-8"><Loading /></div> : (
        <>
          {shipMode && ready.length > 0 && <div className="mt-6"><Alert tone="info">{t('locker.shipModeHint')}</Alert></div>}

          <section aria-labelledby="ready-title" className="mt-8" data-testid="ready-section">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="ready-title" ref={readyHeading} tabIndex={-1} className="scroll-mt-24 text-xl font-bold focus:outline-none">{t('locker.readyTitle')} <span className="text-base font-normal text-charcoal-600" data-testid="ready-count">({ready.length})</span></h2>
              {selectable.length > 0 && (
                <label className="flex items-center gap-2 text-sm font-semibold">
                  <input type="checkbox" className="h-5 w-5 accent-charcoal-900" checked={allSelected} onChange={() => setSelected(allSelected ? [] : selectable.map((i) => i.id))} />
                  {t('locker.selectAll', { count: selectable.length })}
                </label>
              )}
            </div>
            {ready.length > 0 && <p className="mt-1 text-sm text-charcoal-600">{t('locker.selectForShipping')}</p>}
            <div className="mt-4">
              {ready.length === 0 ? (
                <EmptyState
                  title={t('locker.readyEmpty')}
                  action={<LinkButton href="/account/packages/new/">{t('locker.expectPackage')}</LinkButton>}
                />
              ) : (
                <ul className="grid gap-4 md:grid-cols-2">
                  {ready.map((i) => <ItemCard key={i.id} i={i} checked={selected.includes(i.id)} onToggle={() => toggle(i.id)} />)}
                </ul>
              )}
            </div>
          </section>

          {progress.length > 0 && (
            <section aria-labelledby="progress-title" className="mt-10" data-testid="progress-section">
              <h2 id="progress-title" className="text-xl font-bold">{t('locker.progressTitle')} <span className="text-base font-normal text-charcoal-600">({progress.length})</span></h2>
              <ul className="mt-4 grid gap-4 md:grid-cols-2">{progress.map((i) => <ItemCard key={i.id} i={i} />)}</ul>
            </section>
          )}

          {history.length > 0 && (
            <details className="group mt-10 rounded-2xl border border-charcoal-900/10 bg-white p-5" data-testid="history-section">
              <summary className="cursor-pointer list-none text-xl font-bold marker:hidden [&::-webkit-details-marker]:hidden">
                <span className="flex items-center justify-between gap-4">
                  <span>{t('locker.historyTitle')} <span className="text-base font-normal text-charcoal-600">({history.length})</span></span>
                  <span className="text-xl text-accent-700 transition group-open:rotate-45 motion-reduce:transition-none" aria-hidden="true">+</span>
                </span>
              </summary>
              <ul className="mt-4 grid gap-4 md:grid-cols-2">{history.map((i) => <ItemCard key={i.id} i={i} />)}</ul>
            </details>
          )}
        </>
      )}

      {chosen.length > 0 && (
        <ShipBar label={t('locker.shipBarLabel')}>
          <span className="font-semibold">
            {t(chosen.length === 1 ? 'locker.shipBarOne' : 'locker.shipBarMany', { count: chosen.length, weight: weight(chosenWeight), fee: inrShort(config.packagingFeeInr) })}
          </span>
          <Button variant="accent" onClick={() => router.push(`/account/shipments/new/?items=${chosen.map((i) => i.id).join(',')}`)}>{t('locker.requestShippingQuote')}</Button>
        </ShipBar>
      )}
    </>
  );
}

/**
 * The "Ship N items" bar. It sticks above the phone tab bar, and tells the rest of the page its height (`--rl-selbar`)
 * so the WhatsApp button sits above it and the page leaves room for it (see floating-ui.ts and globals.css).
 */
function ShipBar({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  usePublishHeight(ref, '--rl-selbar', 16, 'has-selection-bar');
  return (
    <div ref={ref} role="region" aria-label={label} data-testid="ship-bar" className="rl-above-tabbar sticky z-20 mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-navy-800 px-5 py-4 text-mist-50 shadow-card">
      {children}
    </div>
  );
}

export default function LockerPage() {
  return <Suspense fallback={<Loading />}><Locker /></Suspense>;
}
