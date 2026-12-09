import { z } from 'zod';
import { PAYROLL_KINDS, type PayrollEntry } from '@rootslocker/shared';
import { badRequest, conflict, forbidden } from '../lib/errors';
import { newId } from '../lib/ids';
import { isoDate, parse, requiredText, text } from '../lib/validation';
import { audit } from './audit';
import type { AdminActor, Deps } from './context';
import { assertMonthOpen } from './period-lock';

const paise = z.number().int().nonnegative().max(1e11);
const payrollInput = z.object({
  kind: z.enum(PAYROLL_KINDS).default('SALARY'),
  staffId: requiredText(80),
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose the month (YYYY-MM)'),
  basicInr: z.number().int().positive().max(1e11),
  allowances: z.array(z.object({ label: requiredText(60), amountInr: z.number().int().positive().max(1e11) })).max(10).default([]),
  deductionsInr: paise.default(0),
  employerContributionsInr: paise.default(0),
  paidOn: isoDate,
  paymentMode: z.enum(['CASH', 'UPI', 'BANK_TRANSFER']),
  paymentReference: text(80).optional(),
  note: text(300).optional(),
});

/** Staff to choose from when recording pay (only people who can sign in). */
export async function payrollStaff(deps: Deps) {
  return { items: (await deps.staff.list()).filter((m) => m.enabled).map((m) => ({ id: m.id, name: m.name, email: m.email })).sort((a, b) => a.name.localeCompare(b.name)) };
}

export async function recordPayroll(deps: Deps, input: unknown, actor: AdminActor) {
  const body = parse(payrollInput, input);
  // Segregation of duties: you cannot record your own pay.
  if (body.staffId === actor.id) throw forbidden('You cannot record your own pay. Ask another approver.');
  const paidOn = body.paidOn.slice(0, 10);
  if (paidOn > deps.clock.now().toISOString().slice(0, 10)) throw badRequest('The payment date cannot be in the future');
  const member = (await deps.staff.list()).find((m) => m.id === body.staffId);
  if (!member) throw badRequest('Choose a staff member');
  await assertMonthOpen(deps, body.period, 'record pay');
  const gross = body.basicInr + body.allowances.reduce((s, a) => s + a.amountInr, 0);
  if (body.deductionsInr > gross) throw badRequest('The deductions cannot be more than the gross pay');
  if (body.kind === 'SALARY') {
    const existing = (await deps.repos.payroll.listByOwner(body.staffId, { limit: 500 })).items;
    if (existing.some((e) => e.status === 'ACTIVE' && e.kind === 'SALARY' && e.period === body.period)) throw conflict(`${member.name} already has a salary recorded for ${body.period}. Void it first to correct it.`);
  }
  const now = deps.clock.now().toISOString();
  const entry: PayrollEntry = {
    id: newId(), status: 'ACTIVE', kind: body.kind, staffId: member.id, staffName: member.name, staffEmail: member.email, period: body.period,
    basicInr: body.basicInr, allowances: body.allowances, deductionsInr: body.deductionsInr, employerContributionsInr: body.employerContributionsInr,
    grossInr: gross, netPayInr: gross - body.deductionsInr, costInr: gross + body.employerContributionsInr,
    paidOn, paymentMode: body.paymentMode,
    ...(body.paymentReference ? { paymentReference: body.paymentReference } : {}), ...(body.note ? { note: body.note } : {}),
    recordedBy: actor.id, recordedByEmail: actor.email, createdAt: now, updatedAt: now, version: 1,
  };
  await deps.repos.payroll.create(entry);
  await audit(deps, actor, 'payroll.recorded', { type: 'PAYROLL', id: entry.id }, undefined, { staffId: entry.staffId, period: entry.period, kind: entry.kind, costInr: entry.costInr });
  return entry;
}

export async function listPayroll(deps: Deps, q: { period?: string; staffId?: string; from?: string; to?: string; includeVoided?: boolean }) {
  const all = q.staffId ? (await deps.repos.payroll.listByOwner(q.staffId, { limit: 1000 })).items : (await deps.repos.payroll.listAll({ limit: 1000 })).items;
  const items = all
    .filter((e) => inPeriods(e, q) && (!q.period || e.period === q.period) && (q.includeVoided || e.status === 'ACTIVE'))
    .sort((a, b) => b.period.localeCompare(a.period) || a.staffName.localeCompare(b.staffName));
  return { items, ...payrollTotals(items) };
}

const inPeriods = (e: PayrollEntry, q: { from?: string; to?: string }) => (!q.from || e.period >= q.from.slice(0, 7)) && (!q.to || e.period <= q.to.slice(0, 7));

export function payrollTotals(items: PayrollEntry[]) {
  const live = items.filter((e) => e.status === 'ACTIVE');
  const sum = (f: (e: PayrollEntry) => number) => live.reduce((s, e) => s + f(e), 0);
  return { grossInr: sum((e) => e.grossInr), deductionsInr: sum((e) => e.deductionsInr), netPayInr: sum((e) => e.netPayInr), employerContributionsInr: sum((e) => e.employerContributionsInr), costInr: sum((e) => e.costInr) };
}

/** Payroll cost for the months a date range touches (the whole month counts). */
export async function payrollCostFor(deps: Deps, range: { from?: string; to?: string }) {
  const { items } = await deps.repos.payroll.listAll({ limit: 1000 });
  return payrollTotals(items.filter((e) => inPeriods(e, range)));
}

/** Voids an entry made in error. It stays on record with the reason and stops counting. You cannot void your own pay. */
export async function voidPayroll(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const { reason } = parse(z.object({ reason: requiredText(200) }), input);
  const e = await deps.repos.payroll.getOrThrow(id, 'Payroll entry');
  if (e.staffId === actor.id) throw forbidden('You cannot change your own pay record. Ask another approver.');
  if (e.status === 'VOIDED') throw badRequest('This entry is already voided');
  await assertMonthOpen(deps, e.period, 'void pay');
  const saved = await deps.repos.payroll.save({ ...e, status: 'VOIDED', voidedAt: deps.clock.now().toISOString(), voidedBy: actor.id, voidReason: reason });
  await audit(deps, actor, 'payroll.voided', { type: 'PAYROLL', id }, { status: 'ACTIVE' }, { status: 'VOIDED', reason });
  return saved;
}
