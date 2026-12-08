import { z } from 'zod';
import { EXPENSE_CATEGORIES, EXPENSE_JOB_TYPES, OVERHEAD_ONLY_CATEGORIES, type Expense, type ExpenseJobType } from '@rootslocker/shared';
import { badRequest, forbidden } from '../lib/errors';
import { newId } from '../lib/ids';
import { isoDate, parse, requiredText, text } from '../lib/validation';
import { audit } from './audit';
import type { AdminActor, Deps } from './context';

const expenseInput = z.object({
  category: z.enum(EXPENSE_CATEGORIES),
  /** Paise, positive. */
  amountInr: z.number().int().positive().max(1e10),
  spentOn: isoDate,
  description: requiredText(200),
  reference: text(80).optional(),
  /** The job this cost is for; leave all out for a general expense. Give the id, or the number staff see. */
  jobType: z.enum(EXPENSE_JOB_TYPES).optional(),
  jobId: text(60).optional(),
  jobNumber: text(40).optional(),
});

const today = (deps: Deps) => deps.clock.now().toISOString().slice(0, 10);

export async function recordExpense(deps: Deps, input: unknown, actor: AdminActor) {
  const body = parse(expenseInput, input);
  const spentOn = body.spentOn.slice(0, 10);
  if (spentOn > today(deps)) throw badRequest('The date cannot be in the future');
  let job: Awaited<ReturnType<typeof resolveJob>> | undefined;
  if (body.jobType) {
    if ((OVERHEAD_ONLY_CATEGORIES as readonly string[]).includes(body.category)) throw badRequest('Supplies are overhead: record them as a general expense, not against one order');
    job = await resolveJob(deps, body.jobType, body.jobId, body.jobNumber);
  } else if (body.jobId || body.jobNumber) {
    throw badRequest('Choose the job type');
  }
  const now = deps.clock.now().toISOString();
  const expense: Expense = {
    id: newId(),
    category: body.category,
    amountInr: body.amountInr,
    spentOn,
    description: body.description,
    ...(job ?? {}),
    ...(body.reference ? { reference: body.reference } : {}),
    recordedBy: actor.id,
    recordedByEmail: actor.email,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  await deps.repos.expenses.create(expense);
  await audit(deps, actor, 'expense.recorded', { type: 'EXPENSE', id: expense.id }, undefined, { category: expense.category, amountInr: expense.amountInr, spentOn, jobType: expense.jobType, jobId: expense.jobId });
  return expense;
}

/** Everyone's expenses for someone with `expenses:read`; otherwise only the caller's own. */
export async function listExpenses(deps: Deps, actor: AdminActor, canSeeAll: boolean, q: { from?: string; to?: string; category?: string; scope?: string; jobType?: string; jobId?: string; customerId?: string; limit?: number }) {
  const all = canSeeAll
    ? (await deps.repos.expenses.listAll({ limit: 1000 })).items
    : (await deps.repos.expenses.listByOwner(actor.id, { limit: 1000 })).items;
  const items = all
    .filter((e) => (!q.from || e.spentOn >= q.from.slice(0, 10)) && (!q.to || e.spentOn <= q.to.slice(0, 10)) && (!q.category || e.category === q.category) && matchesScope(e, q))
    .sort((a, b) => b.spentOn.localeCompare(a.spentOn) || b.createdAt.localeCompare(a.createdAt))
    .slice(0, q.limit ?? 200);
  return { items, totalInr: items.reduce((s, e) => s + e.amountInr, 0), summary: summarize(items), ...splitByScope(items) };
}

/** Removes an entry recorded by mistake: its author, or someone with `expenses:read`. */
export async function deleteExpense(deps: Deps, id: string, actor: AdminActor, canManageAll: boolean) {
  const e = await deps.repos.expenses.getOrThrow(id, 'Expense');
  if (e.recordedBy !== actor.id && !canManageAll) throw forbidden('You can only remove expenses you recorded');
  await deps.repos.expenses.delete(id);
  await audit(deps, actor, 'expense.deleted', { type: 'EXPENSE', id }, { category: e.category, amountInr: e.amountInr, spentOn: e.spentOn, recordedBy: e.recordedBy });
  return { ok: true };
}

const matchesScope = (e: Expense, q: { scope?: string; jobType?: string; jobId?: string; customerId?: string }) =>
  (q.scope === 'GENERAL' ? !e.jobId : q.scope === 'ORDER' ? !!e.jobId : true) &&
  (!q.jobType || e.jobType === q.jobType) && (!q.jobId || e.jobId === q.jobId) && (!q.customerId || e.customerId === q.customerId);

/** Finds the job (and its customer) a cost is for. Shopping requests and gift orders are found by number among recent ones. */
async function resolveJob(deps: Deps, jobType: ExpenseJobType, jobId?: string, jobNumber?: string) {
  const number = jobNumber?.trim().toUpperCase();
  if (!jobId && !number) throw badRequest('Give the job number');
  let found: { id: string; number: string; userId: string } | undefined;
  if (jobType === 'SHIPMENT') {
    const s = jobId ? await deps.repos.shipments.get(jobId) : await deps.repos.shipments.findByNumber(number!);
    if (s) found = { id: s.id, number: s.shipmentNumber, userId: s.userId };
  } else if (jobType === 'SHOPPING_REQUEST') {
    const all = jobId ? undefined : (await deps.repos.shoppingRequests.listAll({ limit: 1000 })).items;
    const r = jobId ? await deps.repos.shoppingRequests.get(jobId) : all!.find((x) => x.requestNumber.toUpperCase() === number);
    if (r) found = { id: r.id, number: r.requestNumber, userId: r.userId };
  } else {
    const all = jobId ? undefined : (await deps.repos.giftOrders.listAll({ limit: 1000 })).items;
    const g = jobId ? await deps.repos.giftOrders.get(jobId) : all!.find((x) => x.giftOrderNumber.toUpperCase() === number);
    if (g) found = { id: g.id, number: g.giftOrderNumber, userId: g.userId };
  }
  if (!found) throw badRequest(`No ${jobType.toLowerCase().replace('_', ' ')} found for ${jobId ?? number}`);
  const [user, lockers] = await Promise.all([deps.repos.users.get(found.userId), deps.repos.lockers.listAllByOwner(found.userId)]);
  return { jobType, jobId: found.id, jobNumber: found.number, customerId: found.userId, customerName: user?.fullName, customerLockerId: lockers[0]?.lockerId };
}

/** General (overhead) costs versus costs bound to a customer's order. */
export const splitByScope = (items: Pick<Expense, 'jobId' | 'amountInr'>[]) => ({
  generalInr: items.filter((e) => !e.jobId).reduce((s, e) => s + e.amountInr, 0),
  orderCostsInr: items.filter((e) => e.jobId).reduce((s, e) => s + e.amountInr, 0),
});

export function summarize(items: Pick<Expense, 'category' | 'amountInr'>[]) {
  const byCategory = Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c, 0])) as Record<(typeof EXPENSE_CATEGORIES)[number], number>;
  for (const e of items) byCategory[e.category] += e.amountInr;
  return byCategory;
}

/** Totals for the dashboard, by the day the money was spent. */
export async function expenseTotals(deps: Deps, range: { from?: string; to?: string }) {
  const { items } = await deps.repos.expenses.listAll({ limit: 1000 });
  const inRange = items.filter((e) => (!range.from || e.spentOn >= range.from.slice(0, 10)) && (!range.to || e.spentOn <= range.to.slice(0, 10)));
  return { totalInr: inRange.reduce((s, e) => s + e.amountInr, 0), byCategory: summarize(inRange), ...splitByScope(inRange) };
}
