'use client';

import { LOCKER_ITEM_STATUSES, type Locker, type LockerItem } from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { AdminLink, StatusFilteredList, adminApi, errorText } from '@/components/admin/common';
import { Alert, Button, Card, Input, LinkButton, PageHeader, StatusBadge, Td } from '@/components/ui';
import { t } from '@/i18n';
import { date, weight } from '@/lib/format';

export default function LockersPage() {
  const { can } = useAdmin();
  const [tab, setTab] = useState<'items' | 'lockers'>('items');
  const [userId, setUserId] = useState('');
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();
  return (
    <RequirePermission permission="lockers:read">
      <PageHeader title={t('admin.nav.lockers')} actions={<>{can('packages:create_on_behalf') && <LinkButton href="/admin/packages/new/" variant="secondary">{t('admin.nav.packageNew')}</LinkButton>}{can('lockers:write') && <LinkButton href="/admin/lockers/receive/" variant="accent">{t('admin.nav.receive')}</LinkButton>}</>} />
      <div className="mb-6 flex gap-2" role="tablist">
        {(['items', 'lockers'] as const).map((x) => (
          <Button key={x} role="tab" aria-selected={tab === x} variant={tab === x ? 'primary' : 'secondary'} onClick={() => setTab(x)}>{x === 'items' ? 'Packages & items' : 'Lockers'}</Button>
        ))}
      </div>
      {tab === 'items' ? (
        <StatusFilteredList<LockerItem>
          basePath="/admin/locker-items"
          statuses={LOCKER_ITEM_STATUSES}
          statusEntity="lockerItem"
          initialStatus="INSPECTION_PENDING"
          head={['Item', 'Locker', t('common.status'), 'Weight', 'Location', 'Received', 'Restrictions']}
          row={(i) => (
            <>
              <Td><AdminLink href={`/admin/lockers/item/?id=${i.id}`}>{i.productName}</AdminLink><p className="text-xs text-charcoal-600">{i.seller}{i.pickupRef ? ` · Pickup ${i.pickupRef}` : ''}</p></Td>
              <Td className="font-mono">{i.lockerId}</Td>
              <Td><StatusBadge entity="lockerItem" status={i.status} /></Td>
              <Td>{weight(i.weightGrams)}</Td>
              <Td>{i.storageLocation ?? '—'}</Td>
              <Td>{date(i.receivedAt ?? i.createdAt)}</Td>
              <Td><StatusBadge entity="eligibility" status={i.shippingEligibility} /></Td>
            </>
          )}
        />
      ) : (
        <div className="space-y-6">
          {can('lockers:write') && (
            <Card>
              <h2 className="mb-3 font-bold">Create / assign locker</h2>
              <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const l = await adminApi<Locker>('/admin/lockers', { body: { userId } });
                  setMsg({ tone: 'success', text: `Locker ${l.lockerId} assigned.` });
                } catch (err) {
                  setMsg({ tone: 'error', text: errorText(err) });
                }
              }}>
                <div className="w-80"><Input label="Customer user ID" value={userId} onChange={(e) => setUserId(e.target.value)} required /></div>
                <Button type="submit">Assign new locker</Button>
              </form>
              {msg && <div className="mt-3"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
            </Card>
          )}
          <StatusFilteredList<Locker>
            basePath="/admin/lockers"
            head={['Locker', 'Customer', t('common.status'), 'Warehouse', 'Created']}
            row={(l) => (
              <>
                <Td><AdminLink href={`/admin/lockers/view/?id=${l.lockerId}`}>{l.lockerId}</AdminLink></Td>
                <Td><AdminLink href={`/admin/customers/view/?id=${l.userId}`}>{l.userId.slice(0, 12)}…</AdminLink></Td>
                <Td><StatusBadge entity="locker" status={l.status} /></Td>
                <Td>{l.warehouseId}</Td>
                <Td>{date(l.createdAt)}</Td>
              </>
            )}
          />
        </div>
      )}
    </RequirePermission>
  );
}
