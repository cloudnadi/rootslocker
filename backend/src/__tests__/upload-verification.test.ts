import { describe, expect, it } from 'vitest';
import { customerRouter } from '../api/customer-routes';
import { resolveCustomerAuth } from '../auth/context';
import { verifyRecords } from '../handlers/upload-verifier';
import { MAX_UPLOAD_BYTES, type DownloadOptions, type FileStorage, type PresignedUpload, type StoredObjectInfo } from '../integrations/storage';
import { createHttpHandler } from '../lib/http';
import { adminGetRequest, createShoppingRequest, getCustomerRequest, presignReferenceImage } from '../services/shopping';
import { verifyOwnUpload } from '../services/uploads';
import { SAMPLES } from './file-signature.test';
import { customer, event, testDeps } from './helpers';

/** In-memory bucket: what S3 would hold after the browser's PUT, including the bytes the sender chose. */
class MemoryBucket implements FileStorage {
  objects = new Map<string, { bytes: Uint8Array; contentType: string; size: number }>();
  downloads: Array<{ key: string; options?: DownloadOptions }> = [];
  async presignUpload(key: string, contentType: string, _contentLength: number): Promise<PresignedUpload> {
    return { key, url: `https://s3.test/${key}`, method: 'PUT', headers: { 'content-type': contentType }, expiresInSeconds: 300 };
  }
  async presignDownload(key: string, _exp?: number, options?: DownloadOptions) {
    this.downloads.push({ key, options });
    return `https://s3.test/${key}?download`;
  }
  async inspect(key: string): Promise<StoredObjectInfo | undefined> {
    const o = this.objects.get(key);
    return o && { size: o.size, contentType: o.contentType, head: o.bytes.slice(0, 12) };
  }
  async remove(key: string) {
    this.objects.delete(key);
  }
  /** The browser's PUT (S3 stores any bytes with the declared Content-Type). */
  put(key: string, bytes: Uint8Array, contentType: string, size = bytes.length) {
    this.objects.set(key, { bytes, contentType, size });
  }
}

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });

async function setup() {
  const bucket = new MemoryBucket();
  const t = testDeps(undefined, { storage: bucket });
  await customer(t.deps, 'u1');
  await customer(t.deps, 'u2');
  /** Signs the upload as the API would, then "uploads" the given bytes under the declared type. */
  const upload = async (bytes: Uint8Array, declared: string, user = 'u1', size?: number) => {
    const { key } = await presignReferenceImage(t.deps, user, { contentType: declared, contentLength: Math.max(bytes.length, 1) });
    bucket.put(key, bytes, declared, size);
    return key;
  };
  const request = (key: string) => createShoppingRequest(t.deps, 'u1', { items: [{ productName: 'Saree', quantity: 1, referenceImageKeys: [key] }] }, actor('u1'));
  return { ...t, bucket, upload, request };
}

describe('BUG-003: upload content verification', () => {
  it('rejects a Windows executable renamed .jpg: verify answers 400, the object is deleted and it cannot be attached', async () => {
    const { deps, bucket, upload, request } = await setup();
    const key = await upload(SAMPLES.exe, 'image/jpeg');
    expect(key.endsWith('.jpg')).toBe(true);
    await expect(verifyOwnUpload(deps, 'u1', { key })).rejects.toMatchObject({ statusCode: 400, code: 'UPLOAD_REJECTED', message: expect.stringContaining('not a valid') });
    expect(bucket.objects.has(key)).toBe(false);
    await expect(request(key)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('rejects an unverified executable at request time too (the customer skipped the verify call)', async () => {
    const { bucket, upload, request } = await setup();
    const key = await upload(SAMPLES.exe, 'image/jpeg');
    await expect(request(key)).rejects.toMatchObject({ statusCode: 400, code: 'UPLOAD_REJECTED' });
    expect(bucket.objects.has(key)).toBe(false);
  });

  it('rejects HTML declared as image/png, an SVG, and an empty file', async () => {
    const { deps, upload } = await setup();
    for (const [bytes, type] of [[SAMPLES.html, 'image/png'], [SAMPLES.svg, 'image/png'], [new Uint8Array(), 'image/png']] as const) {
      const key = await upload(bytes, type);
      await expect(verifyOwnUpload(deps, 'u1', { key })).rejects.toMatchObject({ code: 'UPLOAD_REJECTED' });
    }
  });

  it('rejects an object whose size is over 10 MB, and bytes that disagree with the declared type', async () => {
    const { deps, upload } = await setup();
    const big = await upload(SAMPLES.jpeg, 'image/jpeg', 'u1', MAX_UPLOAD_BYTES + 1);
    await expect(verifyOwnUpload(deps, 'u1', { key: big })).rejects.toMatchObject({ code: 'UPLOAD_REJECTED' });
    const mismatch = await upload(SAMPLES.png, 'image/jpeg'); // PNG bytes under a .jpg key
    await expect(verifyOwnUpload(deps, 'u1', { key: mismatch })).rejects.toMatchObject({ code: 'UPLOAD_REJECTED' });
  });

  it.each([
    ['jpeg', 'image/jpeg'],
    ['png', 'image/png'],
    ['webp', 'image/webp'],
    ['pdf', 'application/pdf'],
  ] as const)('accepts a real %s and lets it be attached to a request', async (name, type) => {
    const { deps, bucket, upload, request } = await setup();
    const key = await upload(SAMPLES[name], type);
    await expect(verifyOwnUpload(deps, 'u1', { key })).resolves.toEqual({ key, contentType: type });
    const created = await request(key);
    expect(created.items[0]!.referenceImageKeys).toEqual([key]);
    expect(bucket.objects.has(key)).toBe(true);
  });

  it('cannot verify another customer’s upload or a file that was never uploaded', async () => {
    const { deps, upload } = await setup();
    const theirs = await upload(SAMPLES.jpeg, 'image/jpeg', 'u2');
    await expect(verifyOwnUpload(deps, 'u1', { key: theirs })).rejects.toMatchObject({ statusCode: 400 });
    await expect(verifyOwnUpload(deps, 'u1', { key: 'customers/u1/references/never.jpg' })).rejects.toMatchObject({ statusCode: 404 });
  });

  it('serves reference images to the customer and to staff as downloads of the verified type', async () => {
    const { deps, bucket, upload, request } = await setup();
    const key = await upload(SAMPLES.png, 'image/png');
    const created = await request(key);
    await getCustomerRequest(deps, 'u1', created.id);
    await adminGetRequest(deps, created.id);
    const served = bucket.downloads.filter((d) => d.key === key);
    expect(served.length).toBeGreaterThanOrEqual(2);
    for (const d of served) expect(d.options).toEqual({ attachment: true, contentType: 'image/png' });
  });
});

describe('S3 ObjectCreated verifier (upload-verifier Lambda)', () => {
  const rec = (key: string, bucket = 'uploads') => ({ s3: { bucket: { name: bucket }, object: { key } } });

  it('deletes uploads that are not what they claim and keeps good ones', async () => {
    const { bucket, upload } = await setup();
    const bad = await upload(SAMPLES.exe, 'image/jpeg');
    const good = await upload(SAMPLES.pdf, 'application/pdf');
    const out = await verifyRecords({ Records: [rec(bad), rec(good)] }, () => bucket);
    expect(out).toEqual({ checked: 2, rejected: [bad] });
    expect(bucket.objects.has(bad)).toBe(false);
    expect(bucket.objects.has(good)).toBe(true);
  });

  it('decodes S3 event keys (+ and %xx) and ignores keys outside customers/', async () => {
    const { bucket } = await setup();
    bucket.put('customers/u1/references/a b.jpg', SAMPLES.exe, 'image/jpeg');
    bucket.put('catalog/hero.jpg', SAMPLES.exe, 'image/jpeg');
    const out = await verifyRecords({ Records: [rec('customers/u1/references/a+b.jpg'), rec('catalog/hero.jpg')] }, () => bucket);
    expect(out.checked).toBe(1);
    expect(bucket.objects.has('customers/u1/references/a b.jpg')).toBe(false);
    expect(bucket.objects.has('catalog/hero.jpg')).toBe(true); // not a customer upload: untouched
  });
});

describe('POST /me/uploads/verify', () => {
  it('requires a signed-in customer and reports a rejected file as 400 UPLOAD_REJECTED', async () => {
    const { deps, upload } = await setup();
    const call = createHttpHandler({ name: 'c', router: customerRouter(() => deps), resolveAuth: resolveCustomerAuth });
    const key = await upload(SAMPLES.exe, 'image/jpeg');
    expect((await call(event('POST', '/me/uploads/verify', { body: { key } }))).statusCode).toBe(401);
    const res = await call(event('POST', '/me/uploads/verify', { body: { key }, claims: { sub: 'u1', email: 'u1@example.com', 'cognito:groups': [] } }));
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe('UPLOAD_REJECTED');
  });
});

describe('presigned PUT is pinned to the declared type and size', () => {
  it('signs content-type and content-length, so S3 refuses a different type or length', async () => {
    const { S3Client } = await import('@aws-sdk/client-s3');
    const { S3FileStorage } = await import('../integrations/storage');
    const storage = new S3FileStorage('uploads', new S3Client({ region: 'ap-south-1', credentials: { accessKeyId: 'AKIATEST', secretAccessKey: 'secret' } }));
    const up = await storage.presignUpload('customers/u1/references/a.jpg', 'image/jpeg', 1234);
    const signed = new URL(up.url).searchParams.get('X-Amz-SignedHeaders')!.split(';');
    expect(signed).toEqual(expect.arrayContaining(['content-type', 'content-length']));
    expect(up.headers).toEqual({ 'content-type': 'image/jpeg' });
    await expect(storage.presignUpload('customers/u1/references/a.jpg', 'image/jpeg', MAX_UPLOAD_BYTES + 1)).rejects.toMatchObject({ statusCode: 400 });
    await expect(storage.presignUpload('customers/u1/references/a.svg', 'image/svg+xml', 10)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('serves downloads with attachment disposition and the verified content type', async () => {
    const { S3Client } = await import('@aws-sdk/client-s3');
    const { S3FileStorage } = await import('../integrations/storage');
    const storage = new S3FileStorage('uploads', new S3Client({ region: 'ap-south-1', credentials: { accessKeyId: 'AKIATEST', secretAccessKey: 'secret' } }));
    const url = new URL(await storage.presignDownload('customers/u1/references/a.png', 300, { attachment: true, contentType: 'image/png' }));
    expect(url.searchParams.get('response-content-disposition')).toBe('attachment');
    expect(url.searchParams.get('response-content-type')).toBe('image/png');
  });
});

describe('BUG-017: presign refusals say what is wrong', () => {
  it('names the unsupported type, an empty file and a file over 10 MB', async () => {
    const t = testDeps();
    await expect(presignReferenceImage(t.deps, 'u1', { contentType: 'image/svg+xml', contentLength: 100 })).rejects.toMatchObject({ statusCode: 400, details: [expect.objectContaining({ message: 'This file type is not supported. Use a JPEG, PNG, WebP or PDF file.' })] });
    await expect(presignReferenceImage(t.deps, 'u1', { contentType: 'image/png', contentLength: 0 })).rejects.toMatchObject({ details: [expect.objectContaining({ message: 'The file is empty.' })] });
    await expect(presignReferenceImage(t.deps, 'u1', { contentType: 'image/png', contentLength: 10 * 1024 * 1024 + 1 })).rejects.toMatchObject({ details: [expect.objectContaining({ message: 'The file is larger than 10 MB.' })] });
  });
});
