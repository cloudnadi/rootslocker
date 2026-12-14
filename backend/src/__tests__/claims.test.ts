import { describe, expect, it } from 'vitest';
import { hasPermission } from '@rootslocker/shared';
import type { DownloadOptions, FileStorage, PresignedUpload, StoredObjectInfo } from '../integrations/storage';
import { cancelClaim, confirmClaimReceipt, decideClaim, listClaims, payClaim, presignClaimReceipt, submitClaim } from '../services/claims';
import type { AdminActor } from '../services/context';
import { costingOverview, jobCosting } from '../services/costing';
import { adminDashboard } from '../services/dashboard';
import { SAMPLES } from './file-signature.test';
import { customer, testDeps } from './helpers';

const STAFF: AdminActor = { type: 'ADMIN', id: 'staff-1', email: 'staff@test' };
const OTHER: AdminActor = { type: 'ADMIN', id: 'staff-2', email: 'other@test' };
const FINANCE: AdminActor = { type: 'ADMIN', id: 'fin-1', email: 'fin@test' };
const trip = { category: 'FUEL', amountInr: 85000, spentOn: '2026-08-30', description: 'Pickup run to Kochi', distanceKm: 42 };

class Bucket implements FileStorage {
  objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
  async presignUpload(key: string, contentType: string): Promise<PresignedUpload> { return { key, url: `https://s3.test/${key}`, method: 'PUT', headers: { 'content-type': contentType }, expiresInSeconds: 300 }; }
  async presignDownload(key: string, _e?: number, _o?: DownloadOptions) { return `https://s3.test/${key}?download`; }
  async inspect(key: string): Promise<StoredObjectInfo | undefined> { const o = this.objects.get(key); return o && { size: o.bytes.length, contentType: o.contentType, head: o.bytes.slice(0, 12) }; }
  async remove(key: string) { this.objects.delete(key); }
}

describe('staff claims', () => {
  it('submits a claim awaiting approval and validates input', async () => {
    const { deps } = testDeps();
    const c = await submitClaim(deps, trip, STAFF);
    expect(c).toMatchObject({ status: 'SUBMITTED', claimantId: 'staff-1', category: 'FUEL', distanceKm: 42, claimNumber: expect.stringMatching(/^CLM-/) });
    expect((await deps.repos.audit.recent({ limit: 5 })).items.map((a) => a.action)).toContain('claim.submitted');
    for (const bad of [{ category: 'LUNCH' }, { amountInr: 0 }, { spentOn: '2026-12-01' }, { description: '' }, { jobNumber: 'SH-X' }, { jobType: 'SHIPMENT', jobNumber: 'SH-NOPE' }]) {
      await expect(submitClaim(deps, { ...trip, ...bad }, STAFF)).rejects.toMatchObject({ statusCode: 400 });
    }
  });

  it('follows submit, approve, pay, and records who did what', async () => {
    const { deps } = testDeps();
    const c = await submitClaim(deps, trip, STAFF);
    await expect(payClaim(deps, c.id, { paymentMode: 'UPI' }, FINANCE)).rejects.toMatchObject({ statusCode: 400 }); // not approved yet
    const approved = await decideClaim(deps, c.id, 'APPROVED', {}, FINANCE);
    expect(approved).toMatchObject({ status: 'APPROVED', decidedBy: 'fin-1' });
    await expect(decideClaim(deps, c.id, 'REJECTED', { note: 'late' }, FINANCE)).rejects.toMatchObject({ statusCode: 400 }); // already decided
    const paid = await payClaim(deps, c.id, { paymentMode: 'BANK_TRANSFER', reference: 'UTR123' }, FINANCE);
    expect(paid).toMatchObject({ status: 'PAID', paidBy: 'fin-1', paymentMode: 'BANK_TRANSFER', paymentReference: 'UTR123' });
    const actions = (await deps.repos.audit.recent({ limit: 20 })).items.map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['claim.approved', 'claim.paid']));
  });

  it('needs a reason to reject, and nobody decides or pays their own claim', async () => {
    const { deps } = testDeps();
    const c = await submitClaim(deps, trip, FINANCE);
    await expect(decideClaim(deps, c.id, 'APPROVED', {}, FINANCE)).rejects.toMatchObject({ statusCode: 403 });
    const d = await submitClaim(deps, trip, STAFF);
    await expect(decideClaim(deps, d.id, 'REJECTED', {}, FINANCE)).rejects.toMatchObject({ statusCode: 400 });
    expect(await decideClaim(deps, d.id, 'REJECTED', { note: 'Duplicate of last week' }, FINANCE)).toMatchObject({ status: 'REJECTED', decisionNote: 'Duplicate of last week' });
  });

  it('lets the claimant withdraw only while it awaits approval; staff see only their own claims', async () => {
    const { deps } = testDeps();
    const a = await submitClaim(deps, trip, STAFF);
    await submitClaim(deps, trip, OTHER);
    await expect(cancelClaim(deps, a.id, OTHER)).rejects.toMatchObject({ statusCode: 404 });
    expect((await listClaims(deps, STAFF, false, {})).items).toHaveLength(1);
    expect(await listClaims(deps, FINANCE, true, {})).toMatchObject({ awaitingApprovalInr: 170000 });
    expect((await listClaims(deps, FINANCE, true, { claimantId: 'staff-2' })).items).toHaveLength(1);
    expect(await cancelClaim(deps, a.id, STAFF)).toMatchObject({ status: 'CANCELLED' });
    const b = await submitClaim(deps, trip, STAFF);
    await decideClaim(deps, b.id, 'APPROVED', {}, FINANCE);
    await expect(cancelClaim(deps, b.id, STAFF)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('attaches a verified receipt while awaiting approval, and rejects a bad file', async () => {
    const bucket = new Bucket();
    const { deps } = testDeps(undefined, { storage: bucket });
    const c = await submitClaim(deps, trip, STAFF);
    const up = await presignClaimReceipt(deps, c.id, { contentType: 'application/pdf', contentLength: 100 }, STAFF);
    bucket.objects.set(up.key, { bytes: SAMPLES.pdf, contentType: 'application/pdf' });
    expect((await confirmClaimReceipt(deps, c.id, { receiptId: up.receiptId, key: up.key }, STAFF)).receipts).toHaveLength(1);
    const bad = await presignClaimReceipt(deps, c.id, { contentType: 'application/pdf', contentLength: 100 }, STAFF);
    bucket.objects.set(bad.key, { bytes: SAMPLES.exe, contentType: 'application/pdf' });
    await expect(confirmClaimReceipt(deps, c.id, { receiptId: bad.receiptId, key: bad.key }, STAFF)).rejects.toMatchObject({ statusCode: 400 });
    await expect(presignClaimReceipt(deps, c.id, { contentType: 'application/pdf', contentLength: 100 }, OTHER)).rejects.toMatchObject({ statusCode: 404 });
    await decideClaim(deps, c.id, 'APPROVED', {}, FINANCE);
    await expect(presignClaimReceipt(deps, c.id, { contentType: 'application/pdf', contentLength: 100 }, STAFF)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('counts an approved claim for an order towards that order\'s cost, and the dashboard', async () => {
    const { deps } = testDeps();
    await customer(deps, 'cust-1');
    const now = deps.clock.now().toISOString();
    const stamp = { createdAt: now, updatedAt: now, version: 1 };
    await deps.repos.shipments.create({ id: 'ship-1', shipmentNumber: 'SH-AAA111', userId: 'cust-1', ...stamp } as never);
    await deps.repos.orders.create({ id: 'o1', orderNumber: 'o1', userId: 'cust-1', status: 'PAID', subjectType: 'SHIPMENT', subjectId: 'ship-1', baseAmountInr: 300000, ...stamp } as never);
    const c = await submitClaim(deps, { ...trip, jobType: 'SHIPMENT', jobNumber: 'sh-aaa111' }, STAFF);
    expect(c).toMatchObject({ jobId: 'ship-1', customerId: 'cust-1' });

    expect(await jobCosting(deps, 'SHIPMENT', 'ship-1')).toMatchObject({ incomeInr: 300000, costInr: 0 }); // not approved: not a cost yet
    expect((await adminDashboard(deps, {})).claims).toMatchObject({ awaitingApprovalCount: 1, awaitingApprovalInr: 85000, costInr: 0 });
    await decideClaim(deps, c.id, 'APPROVED', {}, FINANCE);
    expect(await jobCosting(deps, 'SHIPMENT', 'ship-1')).toMatchObject({ costInr: 85000, marginInr: 215000 });
    expect((await costingOverview(deps, {})).jobs[0]).toMatchObject({ jobNumber: 'SH-AAA111', costInr: 85000 });
    expect((await adminDashboard(deps, {})).claims).toMatchObject({ awaitingApprovalCount: 0, toPayInr: 85000, costInr: 85000, byCategory: { FUEL: 85000 } });
    await payClaim(deps, c.id, { paymentMode: 'CASH' }, FINANCE);
    expect((await adminDashboard(deps, {})).claims).toMatchObject({ toPayInr: 0, costInr: 85000 });
  });

  it('is open to every staff role for submitting, and review is Finance-only', () => {
    for (const role of ['OPERATIONS', 'SHOPPING_AGENT', 'SUPPORT', 'FINANCE', 'CONTENT_MANAGER']) expect(hasPermission([role], 'claims:submit')).toBe(true);
    expect(hasPermission(['FINANCE'], 'claims:review')).toBe(true);
    expect(hasPermission(['SUPER_ADMIN'], 'claims:review')).toBe(true);
    for (const role of ['OPERATIONS', 'SHOPPING_AGENT', 'SUPPORT', 'CONTENT_MANAGER']) expect(hasPermission([role], 'claims:review')).toBe(false);
  });
});
