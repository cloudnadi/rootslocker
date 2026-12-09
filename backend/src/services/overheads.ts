import { z } from 'zod';
import { GSTIN_PATTERN, OVERHEAD_CATEGORIES, PAYMENT_MODES, type Overhead, type OverheadCategory, type OverheadReceipt } from '@rootslocker/shared';
import { ALLOWED_UPLOAD_TYPES, MAX_UPLOAD_BYTES } from '../integrations/storage';
import { AppError, badRequest, forbidden, notFound } from '../lib/errors';
import { newId } from '../lib/ids';
import { isoDate, parse, requiredText, text } from '../lib/validation';
import { audit } from './audit';
import type { AdminActor, Deps } from './context';
import { assertMonthOpen } from './period-lock';
import { REJECTED_MESSAGE, safeDownload, verifyStoredUpload } from './uploads';

const overheadInput = z.object({
  category: z.enum(OVERHEAD_CATEGORIES),
  /** Paise, GST included. */
  amountInr: z.number().int().positive().max(1e11),
  /** The GST part (paise), for input tax credit. */
  gstAmountInr: z.number().int().nonnegative().max(1e11).default(0),
  spentOn: isoDate,
  description: requiredText(200),
  vendor: requiredText(120),
  vendorGstin: z.preprocess((v) => (typeof v === 'string' ? v.trim().toUpperCase() || undefined : v), z.string().regex(GSTIN_PATTERN, 'Enter a valid 15-character GSTIN').optional()),
  billNumber: text(60).optional(),
  paymentMode: z.enum(PAYMENT_MODES),
});

const receiptPrefix = (o: Pick<Overhead, 'id'>) => `overheads/${o.id}/`;

export async function recordOverhead(deps: Deps, input: unknown, actor: AdminActor) {
  const body = parse(overheadInput, input);
  const spentOn = body.spentOn.slice(0, 10);
  if (spentOn > deps.clock.now().toISOString().slice(0, 10)) throw badRequest('The date cannot be in the future');
  if (body.gstAmountInr > body.amountInr) throw badRequest('The GST amount cannot be more than the amount paid');
  await assertMonthOpen(deps, spentOn, 'record an overhead');
  const now = deps.clock.now().toISOString();
  const overhead: Overhead = {
    id: newId(), status: 'ACTIVE', category: body.category, amountInr: body.amountInr, gstAmountInr: body.gstAmountInr, spentOn,
    description: body.description, vendor: body.vendor, paymentMode: body.paymentMode, receipts: [],
    ...(body.vendorGstin ? { vendorGstin: body.vendorGstin } : {}),
    ...(body.billNumber ? { billNumber: body.billNumber } : {}),
    recordedBy: actor.id, recordedByEmail: actor.email, createdAt: now, updatedAt: now, version: 1,
  };
  await deps.repos.overheads.create(overhead);
  await audit(deps, actor, 'overhead.recorded', { type: 'OVERHEAD', id: overhead.id }, undefined, { category: overhead.category, amountInr: overhead.amountInr, vendor: overhead.vendor, spentOn });
  return overhead;
}

const inRange = (o: Overhead, q: { from?: string; to?: string }) => (!q.from || o.spentOn >= q.from.slice(0, 10)) && (!q.to || o.spentOn <= q.to.slice(0, 10));

export function overheadTotals(items: Overhead[]) {
  const live = items.filter((o) => o.status === 'ACTIVE');
  const byCategory = Object.fromEntries(OVERHEAD_CATEGORIES.map((c) => [c, 0])) as Record<OverheadCategory, number>;
  for (const o of live) byCategory[o.category] += o.amountInr;
  return { totalInr: live.reduce((s, o) => s + o.amountInr, 0), gstInr: live.reduce((s, o) => s + o.gstAmountInr, 0), byCategory };
}

/** Everyone's overheads for someone with `overheads:view`; otherwise only the caller's own. Voided entries are listed but not totalled. */
export async function listOverheads(deps: Deps, actor: AdminActor, canSeeAll: boolean, q: { from?: string; to?: string; category?: string; vendor?: string; includeVoided?: boolean }) {
  const all = canSeeAll ? (await deps.repos.overheads.listAll({ limit: 1000 })).items : (await deps.repos.overheads.listByOwner(actor.id, { limit: 1000 })).items;
  const vendor = q.vendor?.trim().toLowerCase();
  const items = all
    .filter((o) => inRange(o, q) && (!q.category || o.category === q.category) && (!vendor || o.vendor.toLowerCase().includes(vendor)) && (q.includeVoided || o.status === 'ACTIVE'))
    .sort((a, b) => b.spentOn.localeCompare(a.spentOn) || b.createdAt.localeCompare(a.createdAt));
  const withLinks = await Promise.all(items.map(async (o) => ({ ...o, receipts: await receiptLinks(deps, o) })));
  return { items: withLinks, ...overheadTotals(items) };
}

/** Totals for the dashboard, by the day the money was spent. */
export async function overheadDashboardTotals(deps: Deps, range: { from?: string; to?: string }) {
  const { items } = await deps.repos.overheads.listAll({ limit: 1000 });
  return overheadTotals(items.filter((o) => inRange(o, range)));
}

async function receiptLinks(deps: Deps, o: Overhead) {
  return Promise.all(o.receipts.map(async (r) => ({ ...r, url: await deps.storage.presignDownload(r.s3Key, undefined, safeDownload(r.s3Key)) })));
}

/** Voids an entry made in error. It stays on record with the reason and no longer counts. By its author, or someone with `overheads:manage`. */
export async function voidOverhead(deps: Deps, id: string, input: unknown, actor: AdminActor, canManageAll: boolean) {
  const { reason } = parse(z.object({ reason: requiredText(200) }), input);
  const o = await deps.repos.overheads.getOrThrow(id, 'Overhead');
  if (o.recordedBy !== actor.id && !canManageAll) throw forbidden('You can only void overheads you recorded');
  if (o.status === 'VOIDED') throw badRequest('This entry is already voided');
  await assertMonthOpen(deps, o.spentOn, 'void an overhead');
  const saved = await deps.repos.overheads.save({ ...o, status: 'VOIDED', voidedAt: deps.clock.now().toISOString(), voidedBy: actor.id, voidReason: reason });
  await audit(deps, actor, 'overhead.voided', { type: 'OVERHEAD', id }, { status: 'ACTIVE' }, { status: 'VOIDED', reason });
  return { ...saved, receipts: await receiptLinks(deps, saved) };
}

async function ownedOverhead(deps: Deps, id: string, actor: AdminActor, canManageAll: boolean) {
  const o = await deps.repos.overheads.getOrThrow(id, 'Overhead');
  if (o.recordedBy !== actor.id && !canManageAll) throw notFound('Overhead');
  if (o.status === 'VOIDED') throw badRequest('This entry is voided');
  return o;
}

const receiptInput = z.object({
  contentType: z.string().refine((t) => !!ALLOWED_UPLOAD_TYPES[t], 'Use a JPEG, PNG, WebP or PDF file.'),
  contentLength: z.number().int().positive('The file is empty.').max(MAX_UPLOAD_BYTES, 'The file is larger than 10 MB.'),
});

export async function presignReceipt(deps: Deps, id: string, input: unknown, actor: AdminActor, canManageAll: boolean) {
  const data = parse(receiptInput, input);
  const o = await ownedOverhead(deps, id, actor, canManageAll);
  const receiptId = newId();
  const key = `${receiptPrefix(o)}${receiptId}.${ALLOWED_UPLOAD_TYPES[data.contentType]}`;
  return { receiptId, ...(await deps.storage.presignUpload(key, data.contentType, data.contentLength)) };
}

/** Confirms an uploaded bill or receipt: the file is checked (real type and size) before it is attached. */
export async function confirmReceipt(deps: Deps, id: string, input: unknown, actor: AdminActor, canManageAll: boolean) {
  const data = parse(z.object({ receiptId: z.string().min(10), key: z.string().min(1).max(300) }), input);
  const o = await ownedOverhead(deps, id, actor, canManageAll);
  if (!data.key.startsWith(receiptPrefix(o))) throw badRequest('This file does not belong to this entry');
  const verdict = await verifyStoredUpload(deps.storage, data.key);
  if (!verdict) throw badRequest('The file was not uploaded. Please upload it again.');
  if (!verdict.ok) throw new AppError(400, 'UPLOAD_REJECTED', REJECTED_MESSAGE);
  const receipt: OverheadReceipt = { id: data.receiptId, s3Key: data.key, contentType: verdict.contentType, uploadedAt: deps.clock.now().toISOString(), uploadedBy: actor.id };
  const saved = await deps.repos.overheads.save({ ...o, receipts: [...o.receipts.filter((r) => r.id !== receipt.id), receipt] });
  await audit(deps, actor, 'overhead.receipt.added', { type: 'OVERHEAD', id }, undefined, { receiptId: receipt.id });
  return { ...saved, receipts: await receiptLinks(deps, saved) };
}
