import type { CombinedCosting, CombinedPart, CostingFigures, Expense, ExpenseJobType, LinkedShoppingRequest, Order, Shipment, StaffClaim } from '@rootslocker/shared';
import { notFound } from '../lib/errors';
import { costClaims } from './claims';
import type { Deps } from './context';
import { linkedShoppingRequests, requestsInShipment } from './shopping';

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

type Cost = Pick<Expense, 'jobType' | 'jobId' | 'amountInr'>;

/** A shipment and the shopping requests in it as one figure, with each part and whether its costs are missing. */
function combine(shipment: Pick<Shipment, 'id' | 'shipmentNumber'>, linked: LinkedShoppingRequest[], orders: Order[], costs: Cost[]): CombinedCosting {
  const part = (jobType: ExpenseJobType, jobId: string, jobNumber: string, otherShipments: CombinedPart['otherShipments']): CombinedPart => {
    const mine = costs.filter((c) => c.jobType === jobType && c.jobId === jobId);
    const incomeInr = incomeOf(ordersForJob(orders, jobType, jobId));
    return { jobType, jobId, jobNumber, ...figures(incomeInr, sum(mine)), costMissing: incomeInr > 0 && !mine.length, otherShipments };
  };
  const parts = [part('SHIPMENT', shipment.id, shipment.shipmentNumber, []), ...linked.map((r) => part('SHOPPING_REQUEST', r.id, r.requestNumber, r.otherShipments))];
  return { ...figures(parts.reduce((s, p) => s + p.incomeInr, 0), parts.reduce((s, p) => s + p.costInr, 0)), parts };
}

/** The combined margin of one shipment. */
export async function shipmentCombinedCosting(deps: Deps, shipmentId: string): Promise<CombinedCosting> {
  const shipment = await deps.repos.shipments.getOrThrow(shipmentId, 'Shipment');
  const [linked, orders, expenses, claims] = await Promise.all([linkedShoppingRequests(deps, shipment), deps.repos.orders.listAllByOwner(shipment.userId), allExpenses(deps), costClaims(deps)]);
  return combine(shipment, linked, orders, [...expenses, ...claims]);
}

/**
 * Combined margin of every shipment requested in the period (cancelled ones left out) that has any income or cost,
 * worst first. All of a shipment's income and costs count, whenever they were paid or spent, so a margin is never
 * cut in half by the dates.
 */
export async function shipmentsCosting(deps: Deps, range: { from?: string; to?: string }) {
  const [page, expenses, claims] = await Promise.all([deps.repos.shipments.listAll({ from: range.from, to: range.to, limit: 1000 }), allExpenses(deps), costClaims(deps)]);
  const costs = [...expenses, ...claims];
  const byCustomer = new Map<string, Shipment[]>();
  for (const s of page.items) if (s.status !== 'CANCELLED') byCustomer.set(s.userId, [...(byCustomer.get(s.userId) ?? []), s]);
  const rows = await Promise.all([...byCustomer].map(async ([customerId, mine]) => {
    const [user, orders, items, requests, shipments] = await Promise.all([
      deps.repos.users.get(customerId),
      deps.repos.orders.listAllByOwner(customerId),
      deps.repos.items.listAllByOwner(customerId),
      deps.repos.shoppingRequests.listAllByOwner(customerId),
      deps.repos.shipments.listAllByOwner(customerId),
    ]);
    return mine.map((s) => ({
      shipmentId: s.id, shipmentNumber: s.shipmentNumber, customerId, customerName: user?.fullName, customerLockerId: s.lockerId,
      ...combine(s, requestsInShipment(s, items, requests, shipments), orders, costs),
    }));
  }));
  return rows.flat().filter((r) => r.incomeInr > 0 || r.costInr > 0).sort((a, b) => a.marginInr - b.marginInr);
}

/** One shopping request, shipment or gift order: what it brought in, what it cost, and the cost entries (recorded costs and approved staff claims for it). */
export async function jobCosting(deps: Deps, jobType: ExpenseJobType, jobId: string) {
  const entries = (await allExpenses(deps)).filter((e) => e.jobType === jobType && e.jobId === jobId).sort((a, b) => b.spentOn.localeCompare(a.spentOn));
  const claims = await costClaims(deps, { jobType, jobId });
  const userId = entries[0]?.customerId ?? claims[0]?.customerId ?? (await ownerOf(deps, jobType, jobId));
  const orders = ordersForJob(await deps.repos.orders.listAllByOwner(userId), jobType, jobId);
  const combined = jobType === 'SHIPMENT' ? await shipmentCombinedCosting(deps, jobId) : undefined;
  return { jobType, jobId, ...figures(incomeOf(orders), sum(entries) + sum(claims)), entries, claims, combined };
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
  const [uncosted, shipments] = await Promise.all([uncostedOrders(deps, range), shipmentsCosting(deps, range)]);
  jobs.sort((a, b) => a.marginInr - b.marginInr);
  customers.sort((a, b) => a.marginInr - b.marginInr);
  const total = figures(jobs.reduce((s, j) => s + j.incomeInr, 0), jobs.reduce((s, j) => s + j.costInr, 0));
  return { range, total, jobs, customers, shipments, uncosted };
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

/**
 * One customer across everything they have bought: income from all their paid orders, the costs recorded against
 * their shopping requests, shipments and gift orders, and the margin. Orders with no cost entered are listed with
 * their income so the margin is not read as better than it is.
 */
export async function customerCosting(deps: Deps, customerId: string) {
  await deps.repos.users.getOrThrow(customerId, 'Customer');
  const [orders, expenses, claims] = await Promise.all([deps.repos.orders.listAllByOwner(customerId), allExpenses(deps), costClaims(deps)]);
  const entries = [...expenses, ...claims].filter((e) => e.customerId === customerId && e.jobId);
  const paid = orders.filter((o) => EARNING.has(o.status));

  const byJob = new Map<string, { jobType: ExpenseJobType; jobId: string; jobNumber?: string; incomeInr: number; costInr: number }>();
  const slot = (jobType: ExpenseJobType, jobId: string) => {
    const key = `${jobType}:${jobId}`;
    if (!byJob.has(key)) byJob.set(key, { jobType, jobId, incomeInr: 0, costInr: 0 });
    return byJob.get(key)!;
  };
  for (const e of entries) { const j = slot(e.jobType!, e.jobId!); j.costInr += e.amountInr; j.jobNumber = e.jobNumber; }
  for (const o of paid) if (o.subjectType && o.subjectId && COSTED_SUBJECTS.has(o.subjectType)) slot(o.subjectType as ExpenseJobType, o.subjectId).incomeInr += o.baseAmountInr;

  const jobs = await Promise.all([...byJob.values()].map(async (j) => {
    const costed = entries.some((e) => e.jobId === j.jobId && e.jobType === j.jobType);
    const jobNumber = j.jobNumber ?? (await numberOf(deps, j.jobType, j.jobId));
    return { ...j, jobNumber, costed, ...figures(j.incomeInr, j.costInr) };
  }));
  jobs.sort((a, b) => a.marginInr - b.marginInr);

  const uncosted = jobs.filter((j) => !j.costed && j.incomeInr > 0);
  return {
    customerId,
    ...figures(incomeOf(orders), sum(entries)),
    jobs,
    uncosted: { orders: uncosted.length, incomeInr: uncosted.reduce((s, j) => s + j.incomeInr, 0) },
  };
}

async function numberOf(deps: Deps, jobType: ExpenseJobType, jobId: string) {
  if (jobType === 'SHIPMENT') return (await deps.repos.shipments.get(jobId))?.shipmentNumber;
  if (jobType === 'SHOPPING_REQUEST') return (await deps.repos.shoppingRequests.get(jobId))?.requestNumber;
  return (await deps.repos.giftOrders.get(jobId))?.giftOrderNumber;
}
