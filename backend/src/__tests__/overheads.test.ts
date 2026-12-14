import { describe, expect, it } from 'vitest';
import { hasPermission } from '@rootslocker/shared';
import { MAX_UPLOAD_BYTES, type DownloadOptions, type FileStorage, type PresignedUpload, type StoredObjectInfo } from '../integrations/storage';
import type { AdminActor } from '../services/context';
import { adminDashboard } from '../services/dashboard';
import { confirmReceipt, listOverheads, presignReceipt, recordOverhead, voidOverhead } from '../services/overheads';
import { SAMPLES } from './file-signature.test';
import { testDeps } from './helpers';

const OPS: AdminActor = { type: 'ADMIN', id: 'ops-1', email: 'ops@test' };
const OTHER: AdminActor = { type: 'ADMIN', id: 'ops-2', email: 'other@test' };
const tape = { category: 'SUPPLIES', amountInr: 118000, gstAmountInr: 18000, spentOn: '2026-08-30', description: 'Packing tape x 20', vendor: 'Kochi Packaging', paymentMode: 'UPI', billNumber: 'KP/221', vendorGstin: '32aabcu9603r1zx' };

class Bucket implements FileStorage {
  objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
  async presignUpload(key: string, contentType: string): Promise<PresignedUpload> { return { key, url: `https://s3.test/${key}`, method: 'PUT', headers: { 'content-type': contentType }, expiresInSeconds: 300 }; }
  async presignDownload(key: string, _e?: number, _o?: DownloadOptions) { return `https://s3.test/${key}?download`; }
  async inspect(key: string): Promise<StoredObjectInfo | undefined> { const o = this.objects.get(key); return o && { size: o.bytes.length, contentType: o.contentType, head: o.bytes.slice(0, 12) }; }
  async remove(key: string) { this.objects.delete(key); }
}

describe('company overheads', () => {
  it('records vendor, bill and GST details and validates them', async () => {
    const { deps } = testDeps();
    const o = await recordOverhead(deps, tape, OPS);
    expect(o).toMatchObject({ status: 'ACTIVE', vendor: 'Kochi Packaging', vendorGstin: '32AABCU9603R1ZX', gstAmountInr: 18000, paymentMode: 'UPI', recordedBy: 'ops-1' });
    expect((await deps.repos.audit.recent({ limit: 5 })).items.map((a) => a.action)).toContain('overhead.recorded');
    for (const bad of [{ vendorGstin: 'NOTAGSTIN' }, { gstAmountInr: 999999 }, { spentOn: '2026-12-01' }, { vendor: '' }, { paymentMode: 'BARTER' }, { category: 'LUNCH' }, { amountInr: 0 }]) {
      await expect(recordOverhead(deps, { ...tape, ...bad }, OPS)).rejects.toMatchObject({ statusCode: 400 });
    }
  });

  it('totals by category and GST, scoped to the person unless they can read all', async () => {
    const { deps } = testDeps();
    await recordOverhead(deps, tape, OPS);
    await recordOverhead(deps, { ...tape, category: 'RENT', amountInr: 2000000, gstAmountInr: 0, vendor: 'Landlord' }, OTHER);
    expect((await listOverheads(deps, OPS, false, {})).items).toHaveLength(1);
    const all = await listOverheads(deps, OPS, true, {});
    expect(all).toMatchObject({ totalInr: 2118000, gstInr: 18000, byCategory: { SUPPLIES: 118000, RENT: 2000000 } });
    expect((await listOverheads(deps, OPS, true, { vendor: 'landlord' })).items).toHaveLength(1);
    expect((await listOverheads(deps, OPS, true, { category: 'SUPPLIES', from: '2026-09-01' })).items).toHaveLength(0);
  });

  it('voids rather than deletes: the entry stays on record but no longer counts', async () => {
    const { deps } = testDeps();
    const o = await recordOverhead(deps, tape, OPS);
    await expect(voidOverhead(deps, o.id, { reason: 'Duplicate' }, OTHER, false)).rejects.toMatchObject({ statusCode: 403 });
    await expect(voidOverhead(deps, o.id, {}, OPS, false)).rejects.toMatchObject({ statusCode: 400 });
    await voidOverhead(deps, o.id, { reason: 'Duplicate' }, OTHER, true);
    await expect(voidOverhead(deps, o.id, { reason: 'Again' }, OPS, false)).rejects.toMatchObject({ statusCode: 400 });
    expect(await listOverheads(deps, OPS, true, {})).toMatchObject({ items: [], totalInr: 0 });
    const withVoided = await listOverheads(deps, OPS, true, { includeVoided: true });
    expect(withVoided.items[0]).toMatchObject({ status: 'VOIDED', voidReason: 'Duplicate', voidedBy: 'ops-2' });
    expect(withVoided.totalInr).toBe(0);
  });

  it('attaches a verified receipt and rejects a file that is not what it claims', async () => {
    const bucket = new Bucket();
    const { deps } = testDeps(undefined, { storage: bucket });
    const o = await recordOverhead(deps, tape, OPS);
    const up = await presignReceipt(deps, o.id, { contentType: 'application/pdf', contentLength: 100 }, OPS, false);
    bucket.objects.set(up.key, { bytes: SAMPLES.pdf, contentType: 'application/pdf' });
    const saved = await confirmReceipt(deps, o.id, { receiptId: up.receiptId, key: up.key }, OPS, false);
    expect(saved.receipts[0]).toMatchObject({ contentType: 'application/pdf', url: expect.stringContaining('download') });
    expect((await listOverheads(deps, OPS, true, {})).items[0]!.receipts).toHaveLength(1);

    const bad = await presignReceipt(deps, o.id, { contentType: 'application/pdf', contentLength: 100 }, OPS, false);
    bucket.objects.set(bad.key, { bytes: SAMPLES.exe, contentType: 'application/pdf' });
    await expect(confirmReceipt(deps, o.id, { receiptId: bad.receiptId, key: bad.key }, OPS, false)).rejects.toMatchObject({ statusCode: 400 });
    await expect(confirmReceipt(deps, o.id, { receiptId: 'x'.repeat(12), key: 'overheads/other/f.pdf' }, OPS, false)).rejects.toMatchObject({ statusCode: 400 });
    await expect(presignReceipt(deps, o.id, { contentType: 'application/pdf', contentLength: MAX_UPLOAD_BYTES + 1 }, OPS, false)).rejects.toMatchObject({ statusCode: 400 });
    await expect(presignReceipt(deps, o.id, { contentType: 'application/pdf', contentLength: 10 }, OTHER, false)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('shows on the dashboard for the period, and permissions are role-based', async () => {
    const { deps } = testDeps();
    await recordOverhead(deps, tape, OPS);
    await recordOverhead(deps, { ...tape, spentOn: '2026-07-01' }, OPS);
    expect((await adminDashboard(deps, { from: '2026-08-01' })).overheads).toMatchObject({ totalInr: 118000, gstInr: 18000 });
    expect(hasPermission(['OPERATIONS'], 'overheads:write')).toBe(true);
    expect(hasPermission(['OPERATIONS'], 'overheads:view')).toBe(false);
    expect(hasPermission(['FINANCE'], 'overheads:view')).toBe(true);
    expect(hasPermission(['SHOPPING_AGENT'], 'overheads:write')).toBe(false);
  });
});
