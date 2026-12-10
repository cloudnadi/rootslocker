import { z } from 'zod';
import { MONTH_PATTERN, type MonthClose, type MonthCloseSnapshot } from '@rootslocker/shared';
import { badRequest, conflict } from '../lib/errors';
import { parse, requiredText, text } from '../lib/validation';
import { audit } from './audit';
import { uncostedOrders } from './costing';
import type { AdminActor, Deps } from './context';
import { monthName } from './period-lock';
import { profitAndLoss } from './reports';

const monthParam = (month: string) => parse(z.string().regex(MONTH_PATTERN, 'Choose a month (YYYY-MM)'), month);

const currentMonth = (deps: Deps) => deps.clock.now().toISOString().slice(0, 7);

function bounds(month: string) {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

const pick = (f: MonthCloseSnapshot): MonthCloseSnapshot => ({
  incomeInr: f.incomeInr, orderCostsInr: f.orderCostsInr, grossMarginInr: f.grossMarginInr, unlinkedCostsInr: f.unlinkedCostsInr,
  overheadsInr: f.overheadsInr, staffClaimsInr: f.staffClaimsInr, payrollInr: f.payrollInr, totalCostsInr: f.totalCostsInr, netResultInr: f.netResultInr,
});

/** A viewer who may not see payroll gets no payroll line, and so no total costs or net result either. */
const mask = (s: MonthCloseSnapshot, canSeePayroll: boolean): MonthCloseSnapshot => (canSeePayroll ? s : { ...s, payrollInr: null, totalCostsInr: null, netResultInr: null });
const maskClose = (c: MonthClose, canSeePayroll: boolean): MonthClose => ({ ...c, snapshot: mask(c.snapshot, canSeePayroll) });

/** The last twelve months (this one first) and any older closed month, each open or closed. */
export async function listMonths(deps: Deps, canSeePayroll: boolean) {
  const now = currentMonth(deps);
  const closes = new Map<string, MonthClose>((await deps.repos.monthCloses.listAll({ limit: 500 })).items.map((c) => [c.id, c]));
  const months = new Set<string>(closes.keys());
  for (let i = 0; i < 12; i++) months.add(new Date(Date.UTC(Number(now.slice(0, 4)), Number(now.slice(5, 7)) - 1 - i, 1)).toISOString().slice(0, 7));
  const items = [...months].sort().reverse().map((month) => {
    const close = closes.get(month);
    return { month, name: monthName(month), ended: month < now, status: close?.status ?? 'OPEN', ...(close ? { close: maskClose(close, canSeePayroll) } : {}) };
  });
  return { currentMonth: now, items };
}

/** Just the closed months (YYYY-MM), for the ledger pages. Carries no figures, so anyone who records or views a ledger may see it. */
export async function closedMonths(deps: Deps) {
  const closes = (await deps.repos.monthCloses.listAll({ limit: 500 })).items;
  return { months: closes.filter((c) => c.status === 'CLOSED').map((c) => c.id).sort() };
}

/** What closing a month would lock in, and anything that should be dealt with first. */
export async function previewClose(deps: Deps, month: string) {
  monthParam(month);
  const { from, to } = bounds(month);
  const existing = await deps.repos.monthCloses.get(month);
  const [pending, uncosted, pl, approved] = await Promise.all([
    deps.repos.claims.listByStatus('SUBMITTED', { limit: 1000 }),
    uncostedOrders(deps, { from, to }),
    profitAndLoss(deps, { from, to }, false, true),
    deps.repos.claims.listByStatus('APPROVED', { limit: 1000 }),
  ]);
  const inMonth = <T extends { spentOn: string }>(xs: T[]) => xs.filter((c) => c.spentOn.slice(0, 7) === month);
  const pendingClaims = inMonth(pending.items);
  const unpaidClaims = inMonth(approved.items);
  return {
    month, name: monthName(month), ended: month < currentMonth(deps), status: existing?.status ?? 'OPEN',
    snapshot: pick(pl.total),
    blockers: {
      /** Must be approved or rejected first: approving after the close would change the month's figures. */
      pendingClaims: { count: pendingClaims.length, amountInr: pendingClaims.reduce((s, c) => s + c.amountInr, 0), numbers: pendingClaims.map((c) => c.claimNumber) },
    },
    warnings: {
      /** The month can be closed over these, knowingly. */
      uncostedOrders: { count: uncosted.orders, incomeInr: uncosted.incomeInr },
    },
    info: { approvedUnpaidClaims: { count: unpaidClaims.length, amountInr: unpaidClaims.reduce((s, c) => s + c.amountInr, 0) } },
  };
}

const closeInput = z.object({ note: text(300).optional(), acknowledgeUncosted: z.boolean().optional() });

export async function closeMonth(deps: Deps, month: string, input: unknown, actor: AdminActor) {
  monthParam(month);
  const body = parse(closeInput, input ?? {});
  if (month >= currentMonth(deps)) throw badRequest(`${monthName(month)} has not ended yet, so it cannot be closed.`);
  const existing = await deps.repos.monthCloses.get(month);
  if (existing?.status === 'CLOSED') throw conflict(`${monthName(month)} is already closed.`);
  const p = await previewClose(deps, month);
  if (p.blockers.pendingClaims.count > 0) {
    throw conflict(`${p.blockers.pendingClaims.count} staff claim${p.blockers.pendingClaims.count === 1 ? '' : 's'} for ${p.name} still await approval (${p.blockers.pendingClaims.numbers.join(', ')}). Approve or reject ${p.blockers.pendingClaims.count === 1 ? 'it' : 'them'} first.`);
  }
  if (p.warnings.uncostedOrders.count > 0 && !body.acknowledgeUncosted) {
    throw conflict(`${p.warnings.uncostedOrders.count} paid order${p.warnings.uncostedOrders.count === 1 ? ' has' : 's have'} no costs recorded for ${p.name}, so the margin is overstated. Enter the costs, or close anyway and confirm you know.`);
  }
  const now = deps.clock.now().toISOString();
  const record: MonthClose = {
    id: month, status: 'CLOSED', closedAt: now, closedBy: actor.id, closedByEmail: actor.email, snapshot: p.snapshot,
    ...(body.note ? { note: body.note } : {}),
    ...(p.warnings.uncostedOrders.count > 0 ? { acknowledgedUncostedOrders: p.warnings.uncostedOrders.count } : {}),
    closeCount: (existing?.closeCount ?? 0) + 1, createdAt: existing?.createdAt ?? now, updatedAt: now, version: existing?.version ?? 1,
  };
  const saved = existing ? await deps.repos.monthCloses.save({ ...record, version: existing.version }) : await deps.repos.monthCloses.create(record);
  await audit(deps, actor, 'books.month_closed', { type: 'MONTH_CLOSE', id: month }, existing ? { status: existing.status } : undefined, { status: 'CLOSED', netResultInr: p.snapshot.netResultInr, acknowledgedUncostedOrders: record.acknowledgedUncostedOrders });
  return saved;
}

export async function reopenMonth(deps: Deps, month: string, input: unknown, actor: AdminActor) {
  monthParam(month);
  const { reason } = parse(z.object({ reason: requiredText(300) }), input);
  const existing = await deps.repos.monthCloses.get(month);
  if (existing?.status !== 'CLOSED') throw badRequest(`${monthName(month)} is not closed.`);
  const saved = await deps.repos.monthCloses.save({ ...existing, status: 'REOPENED', reopenedAt: deps.clock.now().toISOString(), reopenedBy: actor.id, reopenReason: reason });
  await audit(deps, actor, 'books.month_reopened', { type: 'MONTH_CLOSE', id: month }, { status: 'CLOSED' }, { status: 'REOPENED', reason });
  return saved;
}

const LINES = ['incomeInr', 'orderCostsInr', 'unlinkedCostsInr', 'overheadsInr', 'staffClaimsInr', 'payrollInr'] as const;

/**
 * Compares a closed month with the books as they are now. Finance records cannot change once it is closed, but income
 * (payments, refunds) can still arrive, so a difference is shown here and not hidden.
 */
export async function checkMonth(deps: Deps, month: string, canSeePayroll: boolean) {
  monthParam(month);
  const close = await deps.repos.monthCloses.get(month);
  if (!close) throw badRequest(`${monthName(month)} has not been closed.`);
  const { from, to } = bounds(month);
  const now = pick((await profitAndLoss(deps, { from, to }, false, true)).total);
  const differences = LINES.flatMap((line) => {
    const was = close.snapshot[line];
    const is = now[line];
    return was !== is ? [{ line, closedInr: canSeePayroll || line !== 'payrollInr' ? was : null, nowInr: canSeePayroll || line !== 'payrollInr' ? is : null }] : [];
  });
  return { month, name: monthName(month), status: close.status, matches: differences.length === 0, differences, closedAt: close.closedAt, snapshot: mask(close.snapshot, canSeePayroll), now: mask(now, canSeePayroll) };
}
