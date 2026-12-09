import type { CostingFigures, Expense, ExpenseJobType, Order, StaffClaim } from '@rootslocker/shared';
import { notFound } from '../lib/errors';
import { costClaims } from './claims';
import type { Deps } from './context';

/** Income recognised for an order: what the customer paid (after offers and credit) once it is paid. */
const EARNING = new Set(['PAID', 'FULFILLING', 'COMPLETED']);

export function figures(incomeInr: number, costInr: number): CostingFigures {
  const marginInr = incomeInr - costInr;
  return { incomeInr, costInr, marginInr, ...(incomeInr > 0 ? { marginPercent: Math.round((marginInr / incomeInr) * 1000) / 10 } : {}) };
}

const incomeOf = (orders: Order[]) => orders.filter((o) => EARNING.has(o.status)).reduce((s, o) => s + o.baseAmountInr, 0);
const ordersForJob = (orders: Order[], jobType: ExpenseJobType, jobId: string) => orders.filter((o) => o.subjectType === jobType && o.subjectId === jobId);
const sum = (xs: Array<Pick<Expense, 'amountInr'>>) => xs.reduce((s, e) => s + e.amountInr, 0);

async function allExpenses(deps: Deps) {
  return (await deps.repos.expenses.listAll({ limit: 1000 })).items;
}

/** One shopping request, shipment or gift order: what it brought in, what it cost, and the cost entries (recorded costs and approved staff claims for it). */
export async function jobCosting(deps: Deps, jobType: ExpenseJobType, jobId: string) {
  const entries = (await allExpenses(deps)).filter((e) => e.jobType === jobType && e.jobId === jobId).sort((a, b) => b.spentOn.localeCompare(a.spentOn));
  const claims = await costClaims(deps, { jobType, jobId });
  const userId = entries[0]?.customerId ?? claims[0]?.customerId ?? (await ownerOf(deps, jobType, jobId));
  const orders = ordersForJob(await deps.repos.orders.listAllByOwner(userId), jobType, jobId);
  return { jobType, jobId, ...figures(incomeOf(orders), sum(entries) + sum(claims)), entries, claims };
}

async function ownerOf(deps: Deps, jobType: ExpenseJobType, jobId: string) {
  const job =
    jobType === 'SHIPMENT' ? await deps.repos.shipments.get(jobId)
    : jobType === 'SHOPPING_REQUEST' ? await deps.repos.shoppingRequests.get(jobId)
    : await deps.repos.giftOrders.get(jobId);
  if (!job) throw notFound('Job');
  return job.userId;
}

/** Every job and customer that has costs recorded, with income, cost and margin, for the period the costs were spent in. */
export async function costingOverview(deps: Deps, range: { from?: string; to?: string }) {
  const from = range.from?.slice(0, 10);
  const to = range.to?.slice(0, 10);
  const asCost = (c: StaffClaim): Expense => ({ id: c.id, category: 'OTHER', amountInr: c.amountInr, spentOn: c.spentOn, description: c.description, jobType: c.jobType, jobId: c.jobId, jobNumber: c.jobNumber, customerId: c.customerId, customerLockerId: c.customerLockerId, customerName: c.customerName, recordedBy: c.claimantId, createdAt: c.createdAt, updatedAt: c.updatedAt, version: c.version });
  const linked = [...(await allExpenses(deps)), ...(await costClaims(deps)).map(asCost)].filter((e) => e.jobId && (!from || e.spentOn >= from) && (!to || e.spentOn <= to));
  const byCustomer = new Map<string, Expense[]>();
  for (const e of linked) byCustomer.set(e.customerId!, [...(byCustomer.get(e.customerId!) ?? []), e]);

  const jobs: Array<{ jobType: ExpenseJobType; jobId: string; jobNumber: string; customerId: string; customerName?: string; customerLockerId?: string } & CostingFigures> = [];
  const customers: Array<{ customerId: string; customerName?: string; customerLockerId?: string; jobs: number } & CostingFigures> = [];
  for (const [customerId, entries] of byCustomer) {
    const orders = await deps.repos.orders.listAllByOwner(customerId);
    const byJob = new Map<string, Expense[]>();
    for (const e of entries) byJob.set(`${e.jobType}:${e.jobId}`, [...(byJob.get(`${e.jobType}:${e.jobId}`) ?? []), e]);
    for (const list of byJob.values()) {
      const e = list[0]!;
      jobs.push({ jobType: e.jobType!, jobId: e.jobId!, jobNumber: e.jobNumber!, customerId, customerName: e.customerName, customerLockerId: e.customerLockerId, ...figures(incomeOf(ordersForJob(orders, e.jobType!, e.jobId!)), sum(list)) });
    }
    // The customer's income is everything they paid for the jobs costed here; their cost is everything recorded against those jobs.
    const mine = jobs.filter((j) => j.customerId === customerId);
    customers.push({ customerId, customerName: entries[0]!.customerName, customerLockerId: entries[0]!.customerLockerId, jobs: mine.length, ...figures(mine.reduce((s, j) => s + j.incomeInr, 0), sum(entries)) });
  }
  const uncosted = await uncostedOrders(deps, range);
  jobs.sort((a, b) => a.marginInr - b.marginInr);
  customers.sort((a, b) => a.marginInr - b.marginInr);
  const total = figures(jobs.reduce((s, j) => s + j.incomeInr, 0), jobs.reduce((s, j) => s + j.costInr, 0));
  return { range, total, jobs, customers, uncosted };
}

const COSTED_SUBJECTS: ReadonlySet<string> = new Set(['SHOPPING_REQUEST', 'SHIPMENT', 'GIFT_ORDER']);

/**
 * Paid orders for a shopping request, shipment or gift order that have no cost recorded anywhere. Their income is in
 * the margin and profit figures but their costs are not, so those figures read better than they are until the costs
 * are entered. (Shop orders are not costed per order.)
 */
export async function uncostedOrders(deps: Deps, range: { from?: string; to?: string }) {
  const [costs, claims, ...pages] = await Promise.all([
    allExpenses(deps),
    costClaims(deps),
    ...['PAID', 'FULFILLING', 'COMPLETED'].map((s) => deps.repos.orders.listByStatus(s, { from: range.from, to: range.to, limit: 1000 })),
  ]);
  const costed = new Set([...costs, ...claims].filter((e) => e.jobId).map((e) => `${e.jobType}:${e.jobId}`));
  const orders = pages.flatMap((p) => p.items).filter((o) => o.subjectType && o.subjectId && COSTED_SUBJECTS.has(o.subjectType) && !costed.has(`${o.subjectType}:${o.subjectId}`));
  return {
    orders: orders.length,
    incomeInr: orders.reduce((s, o) => s + o.baseAmountInr, 0),
    items: orders.slice(0, 50).map((o) => ({ orderNumber: o.orderNumber, jobType: o.subjectType as ExpenseJobType, jobId: o.subjectId!, incomeInr: o.baseAmountInr })),
  };
}
