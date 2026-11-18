import { S3FileStorage, type FileStorage } from '../integrations/storage';
import { logger } from '../lib/logger';
import { verifyStoredUpload } from '../services/uploads';

/**
 * S3 ObjectCreated trigger for customer uploads (customers/…). Reads the first bytes of each new object and deletes
 * it when they do not match the type it claims to be (a Windows executable renamed .jpg, HTML sent as image/png…).
 * This covers uploads made straight to S3 that never went through POST /me/uploads/verify. The API checks again
 * before a file can be attached to a request.
 */
interface S3Event {
  Records?: Array<{ s3: { bucket: { name: string }; object: { key: string } } }>;
}

const storages = new Map<string, S3FileStorage>();
const s3 = (bucket: string): FileStorage => {
  if (!storages.has(bucket)) storages.set(bucket, new S3FileStorage(bucket));
  return storages.get(bucket)!;
};

export const handler = (event: S3Event) => verifyRecords(event, s3);

/** The handler's work, with the storage injected so it can be tested without S3. */
export async function verifyRecords(event: S3Event, storageFor: (bucket: string) => FileStorage) {
  const results: Array<{ key: string; ok: boolean }> = [];
  for (const rec of event.Records ?? []) {
    // S3 event keys are URL-encoded, with spaces as "+".
    const key = decodeURIComponent(rec.s3.object.key.replace(/\+/g, ' '));
    if (!key.startsWith('customers/')) continue;
    const verdict = await verifyStoredUpload(storageFor(rec.s3.bucket.name), key); // throws on S3 errors, so S3 retries the event
    results.push({ key, ok: !!verdict?.ok });
  }
  logger.info('upload verification', { checked: results.length, rejected: results.filter((r) => !r.ok).length });
  return { checked: results.length, rejected: results.filter((r) => !r.ok).map((r) => r.key) };
}
