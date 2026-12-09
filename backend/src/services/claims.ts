import { z } from 'zod';
import { CLAIM_CATEGORIES, CLAIM_COST_STATUSES, EXPENSE_JOB_TYPES, type ClaimReceipt, type StaffClaim } from '@rootslocker/shared';
import { ALLOWED_UPLOAD_TYPES, MAX_UPLOAD_BYTES } from '../integrations/storage';
import { AppError, badRequest, forbidden, notFound } from '../lib/errors';
import { humanRef, newId } from '../lib/ids';
import { isoDate, parse, requiredText, text } from '../lib/validation';
import { audit } from './audit';
import type { AdminActor, Deps } from './context';
import { assertMonthOpen } from './period-lock';
import { resolveJob } from './expenses';
import { REJECTED_MESSAGE, safeDownload, verifyStoredUpload } from './uploads';

const claimInput = z.object({
  category: z.enum(CLAIM_CATEGORIES),
  amountInr: z.number().int().positive().max(1e10),
  spentOn: isoDate,
  description: requiredText(200),
  distanceKm: z.number().positive().max(100_000).optional(),
  /** The customer order this was for, when it was (e.g. a pickup trip). */
  jobType: z.enum(EXPENSE_JOB_TYPES).optional(),
  jobId: text(60).optional(),
  jobNumber: text(40).optional(),
});

const receiptPrefix = (c: Pick<StaffClaim, 'id'>) => `claims/${c.id}/`;

export async function submitClaim(deps: Deps, input: unknown, actor: AdminActor) {
  const body = parse(claimInput, input);
  const spentOn = body.spentOn.slice(0, 10);
  if (spentOn > deps.clock.now().toISOString().slice(0, 10)) throw badRequest('The date cannot be in the future');
  let job: Awaited<ReturnType<typeof resolveJob>> | undefined;
  if (body.jobType) job = await resolveJob(deps, body.jobType, body.jobId, body.jobNumber);
  else if (body.jobId || body.jobNumber) throw badRequest('Choose the order type');
  await assertMonthOpen(deps, spentOn, 'submit a claim');
  const now = deps.clock.now().toISOString();
  const claim: StaffClaim = {
    id: newId(), claimNumber: humanRef('CLM'), status: 'SUBMITTED', claimantId: actor.id, claimantEmail: actor.email,
    category: body.category, amountInr: body.amountInr, spentOn, description: body.description,
    ...(body.distanceKm ? { distanceKm: body.distanceKm } : {}),
    ...(job ?? {}),
    receipts: [], createdAt: now, updatedAt: now, version: 1,
  };
  await deps.repos.claims.create(claim);
  await audit(deps, actor, 'claim.submitted', { type: 'CLAIM', id: claim.id }, undefined, { claimNumber: claim.claimNumber, category: claim.category, amountInr: claim.amountInr, jobId: claim.jobId });
  return claim;
}

const isCost = (c: Pick<StaffClaim, 'status'>) => (CLAIM_COST_STATUSES as readonly string[]).includes(c.status);

/** Everyone's claims for a reviewer; otherwise only the caller's own. */
export async function listClaims(deps: Deps, actor: AdminActor, reviewer: boolean, q: { status?: string; claimantId?: string; from?: string; to?: string }) {
  const all = reviewer
    ? (await deps.repos.claims.listAll({ limit: 1000 })).items
    : (await deps.repos.claims.listByOwner(actor.id, { limit: 1000 })).items;
  const items = all
    .filter((c) => (!q.status || c.status === q.status) && (!q.claimantId || c.claimantId === q.claimantId) && (!q.from || c.spentOn >= q.from.slice(0, 10)) && (!q.to || c.spentOn <= q.to.slice(0, 10)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const withLinks = await Promise.all(items.map(async (c) => ({ ...c, receipts: await receiptLinks(deps, c) })));
  const sum = (xs: StaffClaim[]) => xs.reduce((s, c) => s + c.amountInr, 0);
  return {
    items: withLinks,
    awaitingApprovalInr: sum(items.filter((c) => c.status === 'SUBMITTED')),
    toPayInr: sum(items.filter((c) => c.status === 'APPROVED')),
    paidInr: sum(items.filter((c) => c.status === 'PAID')),
  };
}

async function receiptLinks(deps: Deps, c: StaffClaim) {
  return Promise.all(c.receipts.map(async (r) => ({ ...r, url: await deps.storage.presignDownload(r.s3Key, undefined, safeDownload(r.s3Key)) })));
}

/** The claimant withdraws a claim that has not been decided yet. */
export async function cancelClaim(deps: Deps, id: string, actor: AdminActor) {
  const c = await deps.repos.claims.getOrThrow(id, 'Claim');
  if (c.claimantId !== actor.id) throw notFound('Claim');
  if (c.status !== 'SUBMITTED') throw badRequest('Only a claim awaiting approval can be withdrawn');
  const saved = await deps.repos.claims.save({ ...c, status: 'CANCELLED' });
  await audit(deps, actor, 'claim.cancelled', { type: 'CLAIM', id }, { status: 'SUBMITTED' }, { status: 'CANCELLED' });
  return { ...saved, receipts: await receiptLinks(deps, saved) };
}

/** Segregation of duties: nobody decides or pays their own claim. */
function assertNotOwn(c: StaffClaim, actor: AdminActor) {
  if (c.claimantId === actor.id) throw forbidden('You cannot approve, reject or pay your own claim. Ask another approver.');
}

export async function decideClaim(deps: Deps, id: string, decision: 'APPROVED' | 'REJECTED', input: unknown, actor: AdminActor) {
  const { note } = parse(z.object({ note: decision === 'REJECTED' ? requiredText(300) : text(300).optional() }), input ?? {});
  const c = await deps.repos.claims.getOrThrow(id, 'Claim');
  assertNotOwn(c, actor);
  if (c.status !== 'SUBMITTED') throw badRequest('Only a claim awaiting approval can be decided');
  // Approving makes it a cost of the month it was spent in; rejecting changes no figures, so it stays possible.
  if (decision === 'APPROVED') await assertMonthOpen(deps, c.spentOn, 'approve a claim');
  const saved = await deps.repos.claims.save({ ...c, status: decision, decidedBy: actor.id, decidedByEmail: actor.email, decidedAt: deps.clock.now().toISOString(), ...(note ? { decisionNote: note } : {}) });
  await audit(deps, actor, decision === 'APPROVED' ? 'claim.approved' : 'claim.rejected', { type: 'CLAIM', id }, { status: 'SUBMITTED' }, { status: decision, note });
  return { ...saved, receipts: await receiptLinks(deps, saved) };
}

export async function payClaim(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const body = parse(z.object({ paymentMode: z.enum(['CASH', 'UPI', 'BANK_TRANSFER']), reference: text(80).optional() }), input);
  const c = await deps.repos.claims.getOrThrow(id, 'Claim');
  assertNotOwn(c, actor);
  if (c.status !== 'APPROVED') throw badRequest('Only an approved claim can be marked paid');
  const saved = await deps.repos.claims.save({ ...c, status: 'PAID', paidBy: actor.id, paidAt: deps.clock.now().toISOString(), paymentMode: body.paymentMode, ...(body.reference ? { paymentReference: body.reference } : {}) });
  await audit(deps, actor, 'claim.paid', { type: 'CLAIM', id }, { status: 'APPROVED' }, { status: 'PAID', paymentMode: body.paymentMode, amountInr: c.amountInr });
  return { ...saved, receipts: await receiptLinks(deps, saved) };
}

const receiptInput = z.object({
  contentType: z.string().refine((t) => !!ALLOWED_UPLOAD_TYPES[t], 'Use a JPEG, PNG, WebP or PDF file.'),
  contentLength: z.number().int().positive('The file is empty.').max(MAX_UPLOAD_BYTES, 'The file is larger than 10 MB.'),
});

/** Only the claimant adds receipts, and only until the claim is decided. */
async function editableOwn(deps: Deps, id: string, actor: AdminActor) {
  const c = await deps.repos.claims.getOrThrow(id, 'Claim');
  if (c.claimantId !== actor.id) throw notFound('Claim');
  if (c.status !== 'SUBMITTED') throw badRequest('Receipts can only be added while the claim awaits approval');
  return c;
}

export async function presignClaimReceipt(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const data = parse(receiptInput, input);
  const c = await editableOwn(deps, id, actor);
  const receiptId = newId();
  const key = `${receiptPrefix(c)}${receiptId}.${ALLOWED_UPLOAD_TYPES[data.contentType]}`;
  return { receiptId, ...(await deps.storage.presignUpload(key, data.contentType, data.contentLength)) };
}

export async function confirmClaimReceipt(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const data = parse(z.object({ receiptId: z.string().min(10), key: z.string().min(1).max(300) }), input);
  const c = await editableOwn(deps, id, actor);
  if (!data.key.startsWith(receiptPrefix(c))) throw badRequest('This file does not belong to this claim');
  const verdict = await verifyStoredUpload(deps.storage, data.key);
  if (!verdict) throw badRequest('The file was not uploaded. Please upload it again.');
  if (!verdict.ok) throw new AppError(400, 'UPLOAD_REJECTED', REJECTED_MESSAGE);
  const receipt: ClaimReceipt = { id: data.receiptId, s3Key: data.key, contentType: verdict.contentType, uploadedAt: deps.clock.now().toISOString(), uploadedBy: actor.id };
  const saved = await deps.repos.claims.save({ ...c, receipts: [...c.receipts.filter((r) => r.id !== receipt.id), receipt] });
  await audit(deps, actor, 'claim.receipt.added', { type: 'CLAIM', id }, undefined, { receiptId: receipt.id });
  return { ...saved, receipts: await receiptLinks(deps, saved) };
}

/** Claims that count as a cost (approved or paid), optionally limited to one order. Used by order costing. */
export async function costClaims(deps: Deps, filter: { jobType?: string; jobId?: string } = {}) {
  const { items } = await deps.repos.claims.listAll({ limit: 1000 });
  return items.filter((c) => isCost(c) && (!filter.jobId || (c.jobType === filter.jobType && c.jobId === filter.jobId)));
}

/** Dashboard totals: what is waiting, what is owed, and the cost of approved and paid claims by the day spent. */
export async function claimDashboardTotals(deps: Deps, range: { from?: string; to?: string }) {
  const { items } = await deps.repos.claims.listAll({ limit: 1000 });
  const sum = (xs: StaffClaim[]) => xs.reduce((s, c) => s + c.amountInr, 0);
  const inPeriod = items.filter((c) => isCost(c) && (!range.from || c.spentOn >= range.from.slice(0, 10)) && (!range.to || c.spentOn <= range.to.slice(0, 10)));
  const waiting = items.filter((c) => c.status === 'SUBMITTED');
  const unpaid = items.filter((c) => c.status === 'APPROVED');
  const byCategory = Object.fromEntries(CLAIM_CATEGORIES.map((k) => [k, sum(inPeriod.filter((c) => c.category === k))])) as Record<(typeof CLAIM_CATEGORIES)[number], number>;
  return { costInr: sum(inPeriod), byCategory, awaitingApprovalCount: waiting.length, awaitingApprovalInr: sum(waiting), toPayInr: sum(unpaid) };
}
