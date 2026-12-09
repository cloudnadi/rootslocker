import { badRequest } from '../lib/errors';
import type { Deps } from './context';
import { uncostedOrders } from './costing';
import { adminDashboard } from './dashboard';
import { payrollCostFor } from './payroll';

export interface ProfitLossFigures {
  /** Customer payments received for paid orders (after offers and credit). */
  incomeInr: number;
  /** Costs recorded against customer orders (goods bought, courier, packing, gateway fees). */
  orderCostsInr: number;
  grossMarginInr: number;
  /** Costs recorded without an order. */
  unlinkedCostsInr: number;
  overheadsInr: number;
  /** Approved and paid staff claims (travel, fuel, ...). */
  staffClaimsInr: number;
  /** Salaries, bonuses and allowances plus employer contributions, for the months in the period. */
  /** null when the viewer may not see payroll: the total costs and net result then cannot be given either. */
  payrollInr: number | null;
  totalCostsInr: number | null;
  netResultInr: number | null;
  /** GST paid on overheads, for input tax credit (already inside the overheads figure). */
  overheadGstInr: number;
}

const figures = (d: Awaited<ReturnType<typeof adminDashboard>>, payrollInr: number | null): ProfitLossFigures => {
  const incomeInr = d.metrics.revenueInr;
  const orderCostsInr = d.expenses.orderCostsInr;
  const unlinkedCostsInr = d.expenses.generalInr;
  const overheadsInr = d.overheads.totalInr;
  const staffClaimsInr = d.claims.costInr;
  const totalCostsInr = payrollInr === null ? null : orderCostsInr + unlinkedCostsInr + overheadsInr + staffClaimsInr + payrollInr;
  return { incomeInr, orderCostsInr, grossMarginInr: incomeInr - orderCostsInr, unlinkedCostsInr, overheadsInr, staffClaimsInr, payrollInr, totalCostsInr, netResultInr: totalCostsInr === null ? null : incomeInr - totalCostsInr, overheadGstInr: d.overheads.gstInr };
};

/** First and last day (UTC) of each calendar month touched by the range. */
function months(from: string, to: string) {
  const out: { label: string; from: string; to: string }[] = [];
  const start = new Date(`${from.slice(0, 7)}-01T00:00:00Z`);
  const end = new Date(`${to.slice(0, 7)}-01T00:00:00Z`);
  for (let d = start; d <= end; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    const label = d.toISOString().slice(0, 7);
    out.push({ label, from: `${label}-01`, to: `${label}-${String(last).padStart(2, '0')}` });
  }
  return out;
}

/**
 * A management view of profit and loss for a period: income against every kind of cost the system records.
 * Costs are counted on the day they were spent; income on the day the order was created. It is NOT a statutory
 * profit and loss: GST collected, stock and depreciation are not separated, so use it to run the business and give the
 * CSV to your accountant for the books. Payroll is left out (and so are total costs and the net result) for a viewer
 * who may not see it.
 */
export async function profitAndLoss(deps: Deps, range: { from?: string; to?: string }, byMonth: boolean, includePayroll = true) {
  const to = range.to?.slice(0, 10) ?? deps.clock.now().toISOString().slice(0, 10);
  const from = range.from?.slice(0, 10) ?? `${to.slice(0, 4)}-01-01`;
  if (from > to) throw badRequest('The start date is after the end date');
  const run = async (f: string, t: string) => figures(await adminDashboard(deps, { from: `${f}T00:00:00.000Z`, to: `${t}T23:59:59.999Z` }), includePayroll ? (await payrollCostFor(deps, { from: f, to: t })).costInr : null);
  const list = months(from, to);
  if (byMonth && list.length > 24) throw badRequest('Choose a period of at most 24 months for the monthly view');
  return {
    range: { from, to },
    total: await run(from, to),
    // Income from orders that have no cost entered yet: the result is overstated by roughly this much until they are.
    uncosted: await uncostedOrders(deps, { from, to }),
    ...(byMonth ? { months: await Promise.all(list.map(async (m) => ({ month: m.label, ...(await run(m.from, m.to)) }))) } : {}),
  };
}
