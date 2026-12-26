'use client';

import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, type CombinedCosting, type CostingFigures, type Expense, type ExpenseCategory, type ExpenseJobType, type StaffClaim } from '@rootslocker/shared';
import { useState } from 'react';
import { useAdmin } from '@/components/admin/AdminShell';
import { CombinedMargin } from '@/components/admin/CombinedMargin';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, Input, Loading, Select, Stat } from '@/components/ui';
import { date, inr } from '@/lib/format';

type Costing = CostingFigures & { entries: Expense[]; claims: StaffClaim[]; combined?: CombinedCosting };
const todayIst = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const JOB_CATEGORIES = EXPENSE_CATEGORIES;

/**
 * Internal costs against one job (shopping request, shipment or gift order), with income and margin for Finance.
 * Staff only: nothing here is ever sent to the customer.
 */
export function JobCosting({ jobType, jobId }: { jobType: ExpenseJobType; jobId: string }) {
  const { can } = useAdmin();
  const canSeeMargin = can('expenses:view');
  const costing = useAdminApi<Costing>(canSeeMargin ? `/admin/costing/${jobType}/${jobId}` : null);
  const own = useAdminApi<{ items: Expense[] }>(!canSeeMargin ? `/admin/expenses?jobType=${jobType}&jobId=${jobId}` : null);
  const entries = costing.data?.entries ?? own.data?.items ?? [];
  const reload = () => { costing.reload(); own.reload(); };
  const [d, setD] = useState({ category: JOB_CATEGORIES[0] as ExpenseCategory, amount: '', spentOn: todayIst(), description: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (!can('expenses:write')) return null;

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await adminApi('/admin/expenses', { body: { category: d.category, amountInr: Math.round(Number(d.amount) * 100), spentOn: d.spentOn, description: d.description, jobType, jobId } });
      setD({ ...d, amount: '', description: '' });
      reload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="font-bold">Costs and margin <span className="text-xs font-normal text-charcoal-600">(internal — never shown to the customer)</span></h2>
      {costing.loading || own.loading ? <Loading /> : (
        <div className="mt-3 space-y-4">
          {costing.data?.combined && <CombinedMargin combined={costing.data.combined} />}
          {(costing.data?.combined?.parts.length ?? 0) > 1 && <h3 className="text-sm font-semibold">This shipment only</h3>}
          {costing.data && (
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <Stat label="Income" value={inr(costing.data.incomeInr)} />
              <Stat label="Cost" value={inr(costing.data.costInr)} />
              <Stat label="Margin" value={inr(costing.data.marginInr)} />
              <Stat label="Margin %" value={costing.data.marginPercent === undefined ? '—' : `${costing.data.marginPercent}%`} />
            </div>
          )}
          {(costing.data?.claims ?? []).length > 0 && (
            <ul className="divide-y divide-charcoal-900/10 text-sm">
              {costing.data!.claims.map((x) => <li key={x.id} className="flex justify-between gap-3 py-1.5"><span>{date(x.spentOn)} · Staff claim {x.claimNumber} · {x.description}</span><span className="font-semibold">{inr(x.amountInr)}</span></li>)}
            </ul>
          )}
          {entries.length > 0 && (
            <ul className="divide-y divide-charcoal-900/10 text-sm">
              {entries.map((x) => <li key={x.id} className="flex justify-between gap-3 py-1.5"><span>{date(x.spentOn)} · {EXPENSE_CATEGORY_LABELS[x.category]} · {x.description}</span><span className="font-semibold">{inr(x.amountInr)}</span></li>)}
            </ul>
          )}
          <form onSubmit={add} className="space-y-3">
            {error && <Alert tone="error">{error}</Alert>}
            <div className="grid gap-3 md:grid-cols-4">
              <Select label="Type" value={d.category} onChange={(e) => setD({ ...d, category: e.target.value as ExpenseCategory })}>{JOB_CATEGORIES.map((c) => <option key={c} value={c}>{EXPENSE_CATEGORY_LABELS[c]}</option>)}</Select>
              <Input label="Amount (₹)" type="number" min={0.01} step="0.01" value={d.amount} required onChange={(e) => setD({ ...d, amount: e.target.value })} />
              <Input label="Date spent" type="date" max={todayIst()} value={d.spentOn} required onChange={(e) => setD({ ...d, spentOn: e.target.value })} />
              <Input label="What was it for?" value={d.description} maxLength={200} required onChange={(e) => setD({ ...d, description: e.target.value })} />
            </div>
            <Button type="submit" variant="secondary" disabled={busy}>Add cost</Button>
          </form>
        </div>
      )}
    </Card>
  );
}
