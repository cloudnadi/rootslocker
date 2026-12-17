'use client';

import type { OpenAccountItem } from '@rootslocker/shared';
import { useState } from 'react';
import { AdminLink, adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Button, Checkbox, Loading, StatusBadge, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { inr } from '@/lib/format';

interface Check { openItems: OpenAccountItem[]; creditInr?: number }

const LINK: Partial<Record<OpenAccountItem['kind'], (id: string) => string>> = {
  SHIPMENT: (id) => `/admin/shipments/view/?id=${id}`,
  PACKAGE: (id) => `/admin/lockers/item/?id=${id}`,
  SHOPPING_REQUEST: (id) => `/admin/shopping-requests/view/?id=${id}`,
};
const ENTITY: Record<OpenAccountItem['kind'], string> = {
  SHIPMENT: 'shipment', PACKAGE: 'lockerItem', ORDER: 'order', SHOPPING_REQUEST: 'shopping', GIFT_ORDER: 'gift',
};
const KIND: Record<OpenAccountItem['kind'], string> = {
  SHIPMENT: 'Shipment', PACKAGE: 'Package', ORDER: 'Order', SHOPPING_REQUEST: 'Shopping request', GIFT_ORDER: 'Gift order',
};

/** Admin → Customer → Deactivate account: shows what is still open, asks for a reason (and an acknowledgement if needed). */
export function DeactivateCustomer({ userId, onDone }: { userId: string; onDone: (deactivated: boolean) => void }) {
  const check = useAdminApi<Check>(`/admin/customers/${userId}/deactivation`);
  const [reason, setReason] = useState('');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  if (check.loading) return <Loading />;
  if (!check.data) return <Alert tone="error">{errorText(check.error)}</Alert>;
  const open = check.data.openItems;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(undefined);
    try {
      await adminApi(`/admin/customers/${userId}/deactivate`, { body: { reason, acknowledgeOpenItems: ack } });
      onDone(true);
    } catch (e2) {
      setErr(errorText(e2));
      void check.reload();
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl border border-earth-clay/40 bg-white p-4" data-testid="deactivate-customer">
      <h2 className="font-bold">{t('admin.customers.deactivateTitle')}</h2>
      <p className="text-sm text-charcoal-700">{t('admin.customers.deactivateHint')}</p>
      {check.data.creditInr ? <p className="text-sm">{t('admin.customers.credit', { amount: inr(check.data.creditInr) })}</p> : null}
      {open.length > 0 && (
        <Alert tone="warning" title={t('admin.customers.openItems', { count: open.length })}>
          <ul className="mt-1 space-y-1">
            {open.map((i) => (
              <li key={`${i.kind}-${i.id}`} className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-charcoal-600">{KIND[i.kind]}</span>
                {LINK[i.kind] ? <AdminLink href={LINK[i.kind]!(i.id)}>{i.label}</AdminLink> : <span className="font-semibold">{i.label}</span>}
                <StatusBadge entity={ENTITY[i.kind]} status={i.status} />
              </li>
            ))}
          </ul>
        </Alert>
      )}
      <Textarea label={t('admin.customers.reason')} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} required />
      {open.length > 0 && <Checkbox label={t('admin.customers.acknowledgeOpenItems')} checked={ack} onChange={(e) => setAck(e.target.checked)} required />}
      {err && <Alert tone="error">{err}</Alert>}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="danger" loading={busy}>{t('admin.customers.confirmDeactivate')}</Button>
        <Button type="button" variant="secondary" onClick={() => onDone(false)}>{t('common.cancel')}</Button>
      </div>
    </form>
  );
}
