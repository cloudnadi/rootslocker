'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { CustomerItem, LockerResponse } from '@/components/account/types';
import { Badge, Button, Card, CopyButton, EmptyState, ErrorState, LinkButton, Loading, PageHeader, StatusBadge, cx } from '@/components/ui';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';
import { date, weight } from '@/lib/format';

export default function LockerPage() {
  const router = useRouter();
  const locker = useApi<LockerResponse>('/me/locker');
  const items = useApi<{ items: CustomerItem[] }>('/me/locker/items');
  const [selected, setSelected] = useState<string[]>([]);

  if (locker.loading) return <Loading />;
  if (locker.error || !locker.data) return <ErrorState error={locker.error} onRetry={locker.reload} />;
  const a = locker.data.address;
  const addressText = [a.recipient, a.line1, a.line2, `${a.city}, ${a.state} ${a.pin}`, a.country, a.phone].filter(Boolean).join('\n');
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const selectedWeight = (items.data?.items ?? []).filter((i) => selected.includes(i.id)).reduce((s, i) => s + (i.weightGrams ?? 0), 0);

  return (
    <>
      <PageHeader title={t('locker.title')} actions={<LinkButton href="/account/packages/new/" variant="secondary">{t('locker.expectPackage')}</LinkButton>} />
      <Card className="bg-charcoal-900 text-ivory-100">
        <div className="grid gap-6 md:grid-cols-[1fr_auto] md:items-start">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-gold-400">{t('locker.lockerId')}</p>
            <p className="font-mono text-3xl font-bold text-ivory-50" data-testid="locker-id">{a.lockerId}</p>
            <h2 className="mt-6 text-xs font-bold uppercase tracking-widest text-gold-400">{t('locker.address')}</h2>
            <dl className="mt-2 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
              <div><dt className="text-ivory-300">{t('locker.recipient')}</dt><dd className="font-semibold">{a.recipient}</dd></div>
              <div><dt className="text-ivory-300">{t('profile.addressFields.line1')}</dt><dd className="font-semibold">{a.line1}{a.line2 ? `, ${a.line2}` : ''}, {a.city}</dd></div>
              <div><dt className="text-ivory-300">{t('locker.pin')}</dt><dd className="font-semibold">{a.pin}</dd></div>
              <div><dt className="text-ivory-300">{t('locker.state')}</dt><dd className="font-semibold">{a.state}</dd></div>
              <div><dt className="text-ivory-300">{t('locker.country')}</dt><dd className="font-semibold">{a.country}</dd></div>
              <div><dt className="text-ivory-300">{t('locker.phone')}</dt><dd className="font-semibold">{a.phone}</dd></div>
            </dl>
            <p className="mt-4 text-xs text-ivory-300">{t('locker.addressHint')}</p>
          </div>
          <div className="flex flex-col gap-2 [&_button]:bg-ivory-50">
            <CopyButton value={addressText} label={t('locker.copyAddress')} />
            <CopyButton value={a.lockerId} label={t('locker.copyLockerId')} />
          </div>
        </div>
      </Card>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold">{t('locker.itemsTitle')}</h2>
        <p className="text-sm text-charcoal-600">{t('locker.selectForShipping')}</p>
      </div>
      <div className="mt-4">
        {items.loading ? <Loading /> : !items.data?.items.length ? (
          <EmptyState title={t('locker.noItems')} action={<LinkButton href="/account/packages/new/">{t('locker.expectPackage')}</LinkButton>} />
        ) : (
          <ul className="grid gap-4 md:grid-cols-2">
            {items.data.items.map((i) => {
              const selectable = i.status === 'STORED' && i.restrictions.canProceed;
              const checked = selected.includes(i.id);
              return (
                <li key={i.id} className={cx('rounded-2xl border bg-white p-5 shadow-card', checked ? 'border-gold-500 ring-2 ring-gold-300' : 'border-charcoal-900/10')}>
                  <div className="flex items-start gap-3">
                    {selectable && (
                      <input type="checkbox" className="mt-1 h-5 w-5 accent-charcoal-900" checked={checked} onChange={() => toggle(i.id)} aria-label={`${t('locker.selectForShipping')}: ${i.productName}`} />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge entity="lockerItem" status={i.status} />
                        {i.customerActionRequired && <Badge tone="gold">{t('common.actionRequired')}</Badge>}
                        {i.restrictions.warningKeys.length > 0 && <Badge tone={i.restrictions.canProceed ? 'gold' : 'red'}>{t('shop.restrictions')}</Badge>}
                      </div>
                      <h3 className="mt-2 font-bold">
                        <Link href={`/account/locker/item/?id=${i.id}`} className="hover:underline">{i.productName}</Link>
                      </h3>
                      <p className="text-sm text-charcoal-600">{[i.seller, i.receivedAt ? date(i.receivedAt) : i.expectedDeliveryDate && `${t('locker.fields.expectedDeliveryDate')}: ${date(i.expectedDeliveryDate)}`].filter(Boolean).join(' · ')}</p>
                      <p className="mt-2 text-sm">{weight(i.weightGrams)} {i.storageDeadline && <span className="text-charcoal-600">· {t('locker.fields.storageDeadline')} {date(i.storageDeadline)}</span>}</p>
                      <p className="mt-2 text-sm font-semibold text-charcoal-800">{t('common.next')}: {t(i.nextAction.key)}</p>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {selected.length > 0 && (
        <div className="sticky bottom-4 mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-charcoal-900 px-5 py-4 text-ivory-50 shadow-card">
          <span className="font-semibold">{t('locker.selected', { count: selected.length })} · {weight(selectedWeight)}</span>
          <Button variant="gold" onClick={() => router.push(`/account/shipments/new/?items=${selected.join(',')}`)}>{t('locker.requestShipping')}</Button>
        </div>
      )}
    </>
  );
}
