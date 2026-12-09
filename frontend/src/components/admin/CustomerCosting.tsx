'use client';

import { EXPENSE_JOB_LABELS, type CostingFigures, type ExpenseJobType } from '@rootslocker/shared';
import Link from 'next/link';
import { useAdminApi } from '@/components/admin/common';
import { Alert, Card, DataTable, EmptyState, ErrorState, Loading, Stat, Td } from '@/components/ui';
import { inr } from '@/lib/format';

interface Job extends CostingFigures { jobType: ExpenseJobType; jobId: string; jobNumber?: string; costed: boolean }
interface Result extends CostingFigures { jobs: Job[]; uncosted: { orders: number; incomeInr: number } }

const VIEW: Record<ExpenseJobType, string> = { SHOPPING_REQUEST: '/admin/shopping-requests/view/', SHIPMENT: '/admin/shipments/view/', GIFT_ORDER: '/admin/gifts/view/' };
const pct = (f: CostingFigures) => (f.marginPercent === undefined ? '—' : `${f.marginPercent}%`);

/** Everything this customer has brought in against what it cost, across all their requests and shipments. Staff only. */
export function CustomerCosting({ userId }: { userId: string }) {
  const { data, error, loading, reload } = useAdminApi<Result>(`/admin/customers/${userId}/costing`);
  return (
    <Card>
      <h2 className="font-bold">Income, costs and margin <span className="text-xs font-normal text-charcoal-600">(internal — never shown to the customer)</span></h2>
      {loading ? <Loading /> : error || !data ? <ErrorState error={error} onRetry={reload} /> : (
        <div className="mt-3 space-y-4">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Stat label="Income (all paid orders)" value={inr(data.incomeInr)} />
            <Stat label="Costs recorded" value={inr(data.costInr)} />
            <Stat label="Margin" value={inr(data.marginInr)} />
            <Stat label="Margin %" value={pct(data)} />
          </div>
          {data.uncosted.orders > 0 && (
            <Alert tone="warning" title={`${data.uncosted.orders} paid ${data.uncosted.orders === 1 ? 'order has' : 'orders have'} no costs recorded`}>
              {inr(data.uncosted.incomeInr)} of this income has no cost entered yet, so the real margin is lower than shown.
            </Alert>
          )}
          {!data.jobs.length ? <EmptyState title="No paid orders or costs yet" /> : (
            <DataTable head={['Order', 'Type', 'Income', 'Cost', 'Margin', 'Margin %']}>
              {data.jobs.map((j) => (
                <tr key={`${j.jobType}${j.jobId}`}>
                  <Td><Link className="font-semibold underline" href={`${VIEW[j.jobType]}?id=${j.jobId}`}>{j.jobNumber ?? j.jobId}</Link></Td>
                  <Td>{EXPENSE_JOB_LABELS[j.jobType]}</Td>
                  <Td>{inr(j.incomeInr)}</Td>
                  <Td>{j.costed ? inr(j.costInr) : <span className="text-charcoal-600">none recorded</span>}</Td>
                  <Td className={j.costed && j.marginInr < 0 ? 'font-semibold text-red-700' : ''}>{j.costed ? inr(j.marginInr) : '—'}</Td>
                  <Td>{j.costed ? pct(j) : '—'}</Td>
                </tr>
              ))}
            </DataTable>
          )}
        </div>
      )}
    </Card>
  );
}
