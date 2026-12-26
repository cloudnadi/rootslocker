'use client';

import { EXPENSE_JOB_LABELS, type CombinedCosting, type CostingFigures, type ExpenseJobType } from '@rootslocker/shared';
import { useState } from 'react';
import Link from 'next/link';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, DataTable, EmptyState, ErrorState, Input, Loading, PageHeader, Stat, Td } from '@/components/ui';
import { t } from '@/i18n';
import { inr } from '@/lib/format';

interface Row extends CostingFigures { customerId: string; customerName?: string; customerLockerId?: string }
interface Overview {
  total: CostingFigures;
  jobs: (Row & { jobType: ExpenseJobType; jobId: string; jobNumber: string })[];
  customers: (Row & { jobs: number })[];
  shipments: (Row & CombinedCosting & { shipmentId: string; shipmentNumber: string })[];
  uncosted: { orders: number; incomeInr: number; items: { orderNumber: string; jobType: ExpenseJobType; jobId: string; incomeInr: number }[] };
}

const VIEW: Record<ExpenseJobType, string> = { SHOPPING_REQUEST: '/admin/shopping-requests/view/', SHIPMENT: '/admin/shipments/view/', GIFT_ORDER: '/admin/gifts/view/' };
const pct = (f: CostingFigures) => (f.marginPercent === undefined ? '—' : `${f.marginPercent}%`);
const tone = (f: CostingFigures) => (f.marginInr < 0 ? 'font-semibold text-red-700' : '');

export default function Costing() {
  const { can } = useAdmin();
  // An auditor can read this page but not open the customer or order pages it points to, so those are plain text for them.
  const canOpenOrders = can('shipments:read') && can('shopping:read');
  const canOpenCustomers = can('customers:read');
  const [range, setRange] = useState({ from: '', to: '' });
  const [applied, setApplied] = useState(range);
  const qs = new URLSearchParams({ ...(applied.from ? { from: applied.from } : {}), ...(applied.to ? { to: applied.to } : {}) });
  const { data, error, loading, reload } = useAdminApi<Overview>(`/admin/costing?${qs}`);

  return (
    <RequirePermission permission="expenses:view">
      <PageHeader title={t('admin.nav.costing')} intro="Income against cost for every order that has costs recorded, worst margin first. Internal only — customers never see any of this." />
      <form className="mb-6 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setApplied(range); }}>
        <Input type="date" label={t('admin.from')} value={range.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} />
        <Input type="date" label={t('admin.to')} value={range.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} />
        <Button type="submit" variant="secondary">{t('admin.apply')}</Button>
      </form>
      {loading ? <Loading /> : error || !data ? <ErrorState error={error} onRetry={reload} /> : (
        <div className="space-y-8">
          {data.uncosted.orders > 0 && (
            <Alert tone="warning" title={`${data.uncosted.orders} paid ${data.uncosted.orders === 1 ? 'order has' : 'orders have'} no costs recorded`}>
              {inr(data.uncosted.incomeInr)} of income is not in the table below, so real margins are lower than they look until the costs are entered:{' '}
              {data.uncosted.items.slice(0, 10).map((o, i) => <span key={o.jobId}>{i > 0 && ', '}{canOpenOrders ? <Link className="underline" href={`${VIEW[o.jobType]}?id=${o.jobId}`}>{o.orderNumber}</Link> : o.orderNumber}</span>)}
              {data.uncosted.items.length > 10 && ' and more'}.
            </Alert>
          )}
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Card className="p-4 sm:p-4"><Stat label="Income" value={inr(data.total.incomeInr)} /></Card>
            <Card className="p-4 sm:p-4"><Stat label="Order costs" value={inr(data.total.costInr)} /></Card>
            <Card className="p-4 sm:p-4"><Stat label="Margin" value={inr(data.total.marginInr)} /></Card>
            <Card className="p-4 sm:p-4"><Stat label="Margin %" value={pct(data.total)} /></Card>
          </div>
          <section>
            <h2 className="mb-3 text-lg font-bold">By order</h2>
            {!data.jobs.length ? <EmptyState title={t('common.none')} /> : (
              <DataTable head={['Order', 'Type', 'Customer', 'Income', 'Cost', 'Margin', 'Margin %']}>
                {data.jobs.map((j) => (
                  <tr key={`${j.jobType}${j.jobId}`}>
                    <Td>{canOpenOrders ? <Link className="font-semibold underline" href={`${VIEW[j.jobType]}?id=${j.jobId}`}>{j.jobNumber}</Link> : j.jobNumber}</Td>
                    <Td>{EXPENSE_JOB_LABELS[j.jobType]}</Td>
                    <Td>{j.customerName}<p className="text-xs text-charcoal-600">{j.customerLockerId}</p></Td>
                    <Td>{inr(j.incomeInr)}</Td><Td>{inr(j.costInr)}</Td><Td className={tone(j)}>{inr(j.marginInr)}</Td><Td className={tone(j)}>{pct(j)}</Td>
                  </tr>
                ))}
              </DataTable>
            )}
          </section>
          <section>
            <h2 className="mb-1 text-lg font-bold">By shipment, with its shopping requests</h2>
            <p className="mb-3 text-sm text-charcoal-600">Shipments requested in the chosen dates. Each line adds the shipment and the shopping requests in it, whenever they were paid or their costs spent.</p>
            {!data.shipments.length ? <EmptyState title={t('common.none')} /> : (
              <DataTable head={['Shipment', 'Shopping requests', 'Customer', 'Income', 'Cost', 'Margin', 'Margin %']}>
                {data.shipments.map((s) => {
                  const requests = s.parts.filter((p) => p.jobType === 'SHOPPING_REQUEST');
                  const missing = s.parts.filter((p) => p.costMissing);
                  return (
                    <tr key={s.shipmentId}>
                      <Td>{canOpenOrders ? <Link className="font-semibold underline" href={`${VIEW.SHIPMENT}?id=${s.shipmentId}`}>{s.shipmentNumber}</Link> : s.shipmentNumber}</Td>
                      <Td>{!requests.length ? '—' : requests.map((p) => (
                        <div key={p.jobId}>
                          {canOpenOrders ? <Link className="underline" href={`${VIEW.SHOPPING_REQUEST}?id=${p.jobId}`}>{p.jobNumber}</Link> : p.jobNumber}
                          {p.otherShipments.length > 0 && <p className="text-xs text-charcoal-600">also counted in {p.otherShipments.map((o) => o.shipmentNumber).join(', ')}</p>}
                        </div>
                      ))}</Td>
                      <Td>{s.customerName}<p className="text-xs text-charcoal-600">{s.customerLockerId}</p></Td>
                      <Td>{inr(s.incomeInr)}</Td>
                      <Td>{inr(s.costInr)}{missing.length > 0 && <p className="text-xs font-semibold text-red-700">Missing: {missing.map((p) => p.jobNumber).join(', ')}</p>}</Td>
                      <Td className={tone(s)}>{inr(s.marginInr)}</Td><Td className={tone(s)}>{pct(s)}</Td>
                    </tr>
                  );
                })}
              </DataTable>
            )}
          </section>
          <section>
            <h2 className="mb-3 text-lg font-bold">By customer</h2>
            {!data.customers.length ? <EmptyState title={t('common.none')} /> : (
              <DataTable head={['Customer', 'Orders costed', 'Income', 'Cost', 'Margin', 'Margin %']}>
                {data.customers.map((c) => (
                  <tr key={c.customerId}>
                    <Td>{canOpenCustomers ? <Link className="font-semibold underline" href={`/admin/customers/view/?id=${c.customerId}`}>{c.customerName}</Link> : c.customerName}<p className="text-xs text-charcoal-600">{c.customerLockerId}</p></Td>
                    <Td>{c.jobs}</Td><Td>{inr(c.incomeInr)}</Td><Td>{inr(c.costInr)}</Td><Td className={tone(c)}>{inr(c.marginInr)}</Td><Td className={tone(c)}>{pct(c)}</Td>
                  </tr>
                ))}
              </DataTable>
            )}
          </section>
        </div>
      )}
    </RequirePermission>
  );
}
