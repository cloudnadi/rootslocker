import { z } from 'zod';
import { EXPENSE_CATEGORIES, type Expense } from '@rootslocker/shared';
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
  /** Locker ID of the customer this cost is for; leave out for a general expense. */
  customerLockerId: text(40).optional(),
});

const today = (deps: Deps) => deps.clock.now().toISOString().slice(0, 10);

export async function recordExpense(deps: Deps, input: unknown, actor: AdminActor) {
  const body = parse(expenseInput, input);
  const spentOn = body.spentOn.slice(0, 10);
  if (spentOn > today(deps)) throw badRequest('The date cannot be in the future');
  let customer: { customerId: string; customerLockerId: string; customerName: string } | undefined;
  if (body.customerLockerId) {
    const lockerId = body.customerLockerId.toUpperCase();
    const locker = await deps.repos.lockers.get(lockerId);
    const user = locker && (await deps.repos.users.get(locker.userId));
    if (!locker || !user) throw badRequest(`No customer found with locker ID ${lockerId}`);
    customer = { customerId: user.userId, customerLockerId: locker.lockerId, customerName: user.fullName };
  }
  const now = deps.clock.now().toISOString();
  const expense: Expense = {
    id: newId(),
    category: body.category,
    amountInr: body.amountInr,
    spentOn,
    description: body.description,
    ...(customer ?? {}),
    ...(body.reference ? { reference: body.reference } : {}),
    recordedBy: actor.id,
    recordedByEmail: actor.email,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  await deps.repos.expenses.create(expense);
  await audit(deps, actor, 'expense.recorded', { type: 'EXPENSE', id: expense.id }, undefined, { category: expense.category, amountInr: expense.amountInr, spentOn, customerId: expense.customerId });
  return expense;
}

/** Everyone's expenses for someone with `expenses:read`; otherwise only the caller's own. */
export async function listExpenses(deps: Deps, actor: AdminActor, canSeeAll: boolean, q: { from?: string; to?: string; category?: string; scope?: string; customerLockerId?: string; limit?: number }) {
  const all = canSeeAll
    ? (await deps.repos.expenses.listAll({ limit: 1000 })).items
    : (await deps.repos.expenses.listByOwner(actor.id, { limit: 1000 })).items;
  const items = all
    .filter((e) => (!q.from || e.spentOn >= q.from.slice(0, 10)) && (!q.to || e.spentOn <= q.to.slice(0, 10)) && (!q.category || e.category === q.category) && matchesScope(e, q.scope, q.customerLockerId))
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

const matchesScope = (e: Expense, scope?: string, lockerId?: string) =>
  (scope === 'GENERAL' ? !e.customerId : scope === 'CUSTOMER' ? !!e.customerId : true) && (!lockerId || e.customerLockerId === lockerId.toUpperCase());

/** General business costs versus costs bound to a customer. */
export const splitByScope = (items: Pick<Expense, 'customerId' | 'amountInr'>[]) => ({
  generalInr: items.filter((e) => !e.customerId).reduce((s, e) => s + e.amountInr, 0),
  customerInr: items.filter((e) => e.customerId).reduce((s, e) => s + e.amountInr, 0),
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
