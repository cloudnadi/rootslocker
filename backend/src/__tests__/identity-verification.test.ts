import { describe, expect, it } from 'vitest';
import { hasPermission, idNumberProblem, maskIdNumber } from '@rootslocker/shared';
import { adminRouter } from '../api/admin-routes';
import { resolveAdminAuth } from '../auth/context';
import type { DownloadOptions, FileStorage, PresignedUpload, StoredObjectInfo } from '../integrations/storage';
import { createHttpHandler } from '../lib/http';
import {
  decideIdentityVerification,
  getIdentityVerification,
  listIdentityVerifications,
  myIdentityVerification,
  presignIdDocument,
  submitIdentityVerification,
  withdrawIdentityVerification,
} from '../services/identity';
import { updateProfile } from '../services/profile';
import { ADMIN, customer, event, testDeps } from './helpers';
import { expireIdentityVerifications } from '../services/identity';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const EXE = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00]);

class MemoryBucket implements FileStorage {
  objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
  downloads: Array<{ key: string; expires?: number; options?: DownloadOptions }> = [];
  async presignUpload(key: string, contentType: string): Promise<PresignedUpload> {
    return { key, url: `https://s3.test/${key}`, method: 'PUT', headers: { 'content-type': contentType }, expiresInSeconds: 300 };
  }
  async presignDownload(key: string, expires?: number, options?: DownloadOptions) {
    this.downloads.push({ key, expires, options });
    return `https://s3.test/${key}?download`;
  }
  async inspect(key: string): Promise<StoredObjectInfo | undefined> {
    const o = this.objects.get(key);
    return o && { size: o.bytes.length, contentType: o.contentType, head: o.bytes.slice(0, 12) };
  }
  async remove(key: string) {
    this.objects.delete(key);
  }
}

const me = (id: string) => ({ type: 'CUSTOMER' as const, id });

async function setup() {
  const bucket = new MemoryBucket();
  const t = testDeps(undefined, { storage: bucket });
  await customer(t.deps, 'u1');
  await customer(t.deps, 'u2');
  const upload = async (user = 'u1', bytes = JPEG) => {
    const { key } = await presignIdDocument(t.deps, user, { contentType: 'image/jpeg', contentLength: bytes.length });
    bucket.objects.set(key, { bytes, contentType: 'image/jpeg' });
    return key;
  };
  const submit = async (user = 'u1', over: Record<string, unknown> = {}) =>
    submitIdentityVerification(t.deps, user, { documentType: 'PAN', nameOnDocument: 'Customer U1', documentNumber: 'abcde1234f', files: [{ key: await upload(user), side: 'FRONT' }], consent: true, ...over }, me(user));
  return { ...t, bucket, upload, submit };
}

describe('ID number rules', () => {
  it('checks formats and stores only the last 4 characters', () => {
    expect(idNumberProblem('PAN', 'ABCDE1234F')).toBeUndefined();
    expect(idNumberProblem('PAN', 'ABCD1234F')).toMatch(/10 characters/);
    expect(idNumberProblem('AADHAAR', '1234')).toBeUndefined();
    // The full Aadhaar number is never collected.
    expect(idNumberProblem('AADHAAR', '2345 6789 0123')).toMatch(/last 4 digits/);
    expect(idNumberProblem('VOTER_ID', 'abc1234567')).toBeUndefined();
    expect(maskIdNumber('PAN', 'abcde1234f')).toBe('XXXXXX234F');
    expect(maskIdNumber('AADHAAR', '0123')).toBe('XXXX XXXX 0123');
    expect(maskIdNumber('PASSPORT', 'Z 1234-567')).toBe('XXXX4567');
  });

  it('gives the review permission to support and operations, not to finance or auditors', () => {
    expect(hasPermission(['SUPER_ADMIN'], 'identity:review')).toBe(true);
    expect(hasPermission(['SUPPORT'], 'identity:review')).toBe(true);
    expect(hasPermission(['OPERATIONS'], 'identity:review')).toBe(true);
    expect(hasPermission(['FINANCE'], 'identity:review')).toBe(false);
    expect(hasPermission(['AUDITOR'], 'identity:review')).toBe(false);
  });
});

describe('profile verification with a government ID', () => {
  it('submits, shows pending on the profile, and keeps no full number or storage key for the customer', async () => {
    const { deps, submit } = await setup();
    const v = await submit();
    expect(v).toMatchObject({ status: 'PENDING', documentType: 'PAN', documentNumberMasked: 'XXXXXX234F', fileCount: 1 });
    expect(JSON.stringify(v)).not.toContain('customers/');
    const stored = await deps.repos.identityVerifications.get(v.id);
    expect(JSON.stringify(stored)).not.toMatch(/ABCDE1234F/i);
    expect((await deps.repos.users.get('u1'))?.identityVerification).toMatchObject({ status: 'PENDING', verificationId: v.id, documentType: 'PAN' });
    expect((await myIdentityVerification(deps, 'u1')).verification?.id).toBe(v.id);
  });

  it('rejects files from another account, files that are not images or PDFs, and missing consent', async () => {
    const { submit, upload, bucket } = await setup();
    const other = await upload('u2');
    await expect(submit('u1', { files: [{ key: other, side: 'FRONT' }] })).rejects.toThrow(/does not belong/);
    const exe = await upload('u1', EXE);
    await expect(submit('u1', { files: [{ key: exe, side: 'FRONT' }] })).rejects.toMatchObject({ code: 'UPLOAD_REJECTED' });
    expect(bucket.objects.has(exe)).toBe(false);
    const invalid = (path: string, message: RegExp) => ({ details: expect.arrayContaining([expect.objectContaining({ path, message: expect.stringMatching(message) })]) });
    await expect(submit('u1', { consent: false })).rejects.toMatchObject(invalid('consent', /confirm/));
    await expect(submit('u1', { documentType: 'AADHAAR', documentNumber: '1234', issuingCountry: 'JP' })).rejects.toMatchObject(invalid('issuingCountry', /issued in India/));
    await expect(submit('u1', { files: [{ key: await upload(), side: 'BACK' }] })).rejects.toMatchObject(invalid('files', /front/));
    await expect(submit('u1', { documentNumber: '123' })).rejects.toMatchObject(invalid('documentNumber', /10 characters/));
  });

  it('allows one submission at a time and none once verified', async () => {
    const { deps, submit } = await setup();
    const v = await submit();
    await expect(submit()).rejects.toThrow(/already waiting/);
    await expect(presignIdDocument(deps, 'u1', { contentType: 'image/jpeg', contentLength: 10 })).rejects.toThrow(/already waiting/);
    await decideIdentityVerification(deps, v.id, 'VERIFIED', {}, ADMIN);
    await expect(submitIdentityVerification(deps, 'u1', { documentType: 'PAN', nameOnDocument: 'x', documentNumber: 'ABCDE1234F', files: [{ key: 'customers/identity/u1/x.jpg', side: 'FRONT' }], consent: true }, me('u1'))).rejects.toThrow(/already verified/);
  });

  it('approves: profile verified, customer told, every view audited, and the documents deleted', async () => {
    const { deps, submit, bucket } = await setup();
    const v = await submit();
    const queue = await listIdentityVerifications(deps, { status: 'PENDING' });
    expect(queue.items.map((i) => i.id)).toEqual([v.id]);
    expect(JSON.stringify(queue)).not.toContain('https://');

    const detail = await getIdentityVerification(deps, v.id, ADMIN);
    expect(detail.files).toHaveLength(1);
    expect(bucket.downloads[0]).toMatchObject({ expires: 120, options: { attachment: true, contentType: 'image/jpeg' } });
    const audits = await deps.repos.audit.forUser('u1');
    expect(audits.some((a) => a.action === 'identity.documents.viewed')).toBe(true);

    await decideIdentityVerification(deps, v.id, 'VERIFIED', {}, ADMIN);
    const profile = await deps.repos.users.get('u1');
    expect(profile?.identityVerification).toMatchObject({ status: 'VERIFIED', verifiedAt: expect.any(String) });
    // Only the masked record is kept once staff have decided.
    expect(bucket.objects.size).toBe(0);
    expect((await deps.repos.identityVerifications.get(v.id))?.filesDeletedAt).toBeDefined();
    expect((await getIdentityVerification(deps, v.id, ADMIN)).files).toEqual([]);
    const notes = await deps.repos.notifications.listByOwner('u1', { limit: 20 });
    expect(notes.items.some((n) => n.event === 'ID_VERIFIED')).toBe(true);
    await expect(decideIdentityVerification(deps, v.id, 'REJECTED', { reason: 'late' }, ADMIN)).rejects.toThrow(/awaiting review/);
  });

  it('rejects with a reason, deletes the files, and lets the customer try again', async () => {
    const { deps, submit, bucket } = await setup();
    const v = await submit();
    await expect(decideIdentityVerification(deps, v.id, 'REJECTED', {}, ADMIN)).rejects.toThrow();
    const saved = await decideIdentityVerification(deps, v.id, 'REJECTED', { reason: 'The photo is blurred.' }, ADMIN);
    expect(saved.filesDeletedAt).toBeDefined();
    expect(bucket.objects.size).toBe(0);
    expect((await deps.repos.users.get('u1'))?.identityVerification?.status).toBe('REJECTED');
    expect((await myIdentityVerification(deps, 'u1')).verification).toMatchObject({ status: 'REJECTED', rejectionReason: 'The photo is blurred.' });
    expect((await getIdentityVerification(deps, v.id, ADMIN)).files).toEqual([]);
    const again = await submit();
    expect(again.status).toBe('PENDING');
  });

  it('withdraws a pending submission and deletes its files', async () => {
    const { deps, submit, bucket } = await setup();
    await submit();
    const w = await withdrawIdentityVerification(deps, 'u1', me('u1'));
    expect(w.status).toBe('WITHDRAWN');
    expect(bucket.objects.size).toBe(0);
    expect((await deps.repos.users.get('u1'))?.identityVerification).toBeUndefined();
    await expect(withdrawIdentityVerification(deps, 'u1', me('u1'))).rejects.toThrow(/no ID waiting/);
  });

  it('locks the profile name while an ID is pending or verified', async () => {
    const { deps, submit } = await setup();
    await updateProfile(deps, 'u1', { fullName: 'Renamed Before' }, me('u1'));
    await submit();
    await expect(updateProfile(deps, 'u1', { fullName: 'Someone Else' }, me('u1'))).rejects.toThrow(/cannot be changed/);
    // Sending the same name back (the profile form always does) is fine.
    await expect(updateProfile(deps, 'u1', { fullName: 'Renamed Before', preferredCurrency: 'USD' }, me('u1'))).resolves.toBeDefined();
  });

  it('keeps the queue behind the identity:review permission', async () => {
    const { deps } = await setup();
    const handler = createHttpHandler({ name: 'a', router: adminRouter(() => deps), resolveAuth: resolveAdminAuth });
    const finance = await handler(event('GET', '/admin/identity-verifications', { claims: { sub: 'f1', email: 'f@test', 'cognito:groups': ['FINANCE'] } }));
    expect(finance.statusCode).toBe(403);
    const support = await handler(event('GET', '/admin/identity-verifications', { claims: { sub: 's1', email: 's@test', 'cognito:groups': ['SUPPORT'] } }));
    expect(support.statusCode).toBe(200);
  });
});

describe('documents that expire', () => {
  // testDeps starts on 2026-09-01 (IST).
  const passport = (expiresOn?: string) => ({ documentType: 'PASSPORT', documentNumber: 'Z1234567', ...(expiresOn ? { expiresOn } : {}) });

  it('asks for the expiry date of a passport or licence and refuses an expired one', async () => {
    const { submit } = await setup();
    await expect(submit('u1', passport())).rejects.toMatchObject({ details: expect.arrayContaining([expect.objectContaining({ path: 'expiresOn' })]) });
    await expect(submit('u1', passport('2026-09-01'))).rejects.toThrow(/expired/);
    const v = await submit('u1', passport('2030-01-31'));
    expect(v.expiresOn).toBe('2030-01-31');
  });

  it('lets staff correct the date, and will not approve an expired document', async () => {
    const { deps, submit } = await setup();
    const v = await submit('u1', passport('2030-01-31'));
    await expect(decideIdentityVerification(deps, v.id, 'VERIFIED', { expiresOn: '2026-08-01' }, ADMIN)).rejects.toThrow(/expired/);
    await decideIdentityVerification(deps, v.id, 'VERIFIED', { expiresOn: '2029-12-31' }, ADMIN);
    expect((await deps.repos.users.get('u1'))?.identityVerification).toMatchObject({ status: 'VERIFIED', expiresOn: '2029-12-31' });
  });

  it('reminds 30 days before, expires the verification after the date, and asks for a new upload', async () => {
    const { deps, submit, advance } = await setup();
    const v = await submit('u1', passport('2026-10-15'));
    await decideIdentityVerification(deps, v.id, 'VERIFIED', {}, ADMIN);
    expect(await expireIdentityVerifications(deps)).toEqual({ reminded: 0, expired: 0 });
    advance(15); // 2026-09-16: 29 days left
    expect(await expireIdentityVerifications(deps)).toEqual({ reminded: 1, expired: 0 });
    expect(await expireIdentityVerifications(deps)).toEqual({ reminded: 0, expired: 0 }); // once only
    advance(30); // 2026-10-16: the day after expiry
    expect(await expireIdentityVerifications(deps)).toEqual({ reminded: 0, expired: 1 });
    expect((await deps.repos.users.get('u1'))?.identityVerification?.status).toBe('EXPIRED');
    expect((await myIdentityVerification(deps, 'u1')).verification?.status).toBe('EXPIRED');
    const events = (await deps.repos.notifications.listByOwner('u1', { limit: 50 })).items.map((n) => n.event);
    expect(events).toEqual(expect.arrayContaining(['ID_EXPIRING', 'ID_EXPIRED']));
    // The name unlocks, and a new document can be uploaded.
    await expect(updateProfile(deps, 'u1', { fullName: 'New Name' }, me('u1'))).resolves.toBeDefined();
    expect((await submit('u1', passport('2036-10-15'))).status).toBe('PENDING');
  });

  it('keeps the profile verified while a renewal is checked, then switches to the new document', async () => {
    const { deps, submit, advance } = await setup();
    const old = await submit('u1', passport('2026-10-15'));
    await decideIdentityVerification(deps, old.id, 'VERIFIED', {}, ADMIN);
    await expect(submit('u1', passport('2036-10-15'))).rejects.toThrow(/already verified/);
    advance(20); // inside the 30-day window
    expect((await myIdentityVerification(deps, 'u1')).canRenew).toBe(true);
    const renewal = await submit('u1', passport('2036-10-15'));
    expect((await deps.repos.users.get('u1'))?.identityVerification).toMatchObject({ status: 'VERIFIED', verificationId: old.id });
    expect((await myIdentityVerification(deps, 'u1')).verifiedWith?.id).toBe(old.id);
    // A rejected renewal leaves the earlier verification alone.
    await decideIdentityVerification(deps, renewal.id, 'REJECTED', { reason: 'Blurred.' }, ADMIN);
    expect((await deps.repos.users.get('u1'))?.identityVerification).toMatchObject({ status: 'VERIFIED', verificationId: old.id });
    const second = await submit('u1', passport('2036-10-15'));
    await decideIdentityVerification(deps, second.id, 'VERIFIED', {}, ADMIN);
    expect((await deps.repos.users.get('u1'))?.identityVerification).toMatchObject({ status: 'VERIFIED', verificationId: second.id, expiresOn: '2036-10-15' });
    advance(30);
    // The replaced document expires quietly: no notice, and the profile stays verified.
    expect(await expireIdentityVerifications(deps)).toEqual({ reminded: 0, expired: 1 });
    expect((await deps.repos.users.get('u1'))?.identityVerification?.status).toBe('VERIFIED');
  });
});
