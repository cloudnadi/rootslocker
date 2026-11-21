import { z } from 'zod';
import { detectFileType, matchesDeclaredType, typeFromKey } from '../lib/file-signature';
import { AppError } from '../lib/errors';
import { logger } from '../lib/logger';
import { MAX_UPLOAD_BYTES, type FileStorage } from '../integrations/storage';
import { parse } from '../lib/validation';
import type { Deps } from './context';

/**
 * Customer uploads are presigned PUTs straight to S3, so the API never sees the bytes. The declared Content-Type and
 * size are pinned in the signature, but the CONTENT is whatever the client sends: an executable renamed .jpg is
 * accepted by S3. These checks look at the real first bytes and delete anything that is not what it claims to be.
 */

export const REJECTED_MESSAGE = 'This file is not a valid JPEG, PNG, WebP or PDF, so it was not accepted. Choose a different file.';
const rejected = () => new AppError(400, 'UPLOAD_REJECTED', REJECTED_MESSAGE);

export type UploadVerdict = { ok: true; contentType: string } | { ok: false; reason: string; detected?: string };

/** Judges a stored object by its first bytes. Pure apart from reading the object. */
export async function judgeUpload(storage: FileStorage, key: string): Promise<UploadVerdict | undefined> {
  const info = await storage.inspect(key);
  if (!info) return undefined;
  const claimed = typeFromKey(key);
  if (!claimed) return { ok: false, reason: 'unsupported extension' };
  if (info.size === 0 || info.size > MAX_UPLOAD_BYTES) return { ok: false, reason: `size ${info.size}` };
  if (!matchesDeclaredType(claimed, info.head)) return { ok: false, reason: 'content does not match the declared type', detected: detectFileType(info.head) };
  // The uploader also declared a Content-Type when the URL was signed; it has to agree with the bytes too.
  if (info.contentType && info.contentType !== claimed) return { ok: false, reason: `stored as ${info.contentType}`, detected: claimed };
  return { ok: true, contentType: claimed };
}

/** Verifies one stored upload and deletes it when it is not what it claims to be. Returns the verified type. */
export async function verifyStoredUpload(storage: FileStorage, key: string): Promise<UploadVerdict | undefined> {
  const verdict = await judgeUpload(storage, key);
  if (verdict && !verdict.ok) {
    await storage.remove(key);
    logger.warn('upload.rejected', { key, reason: verdict.reason, detected: verdict.detected });
  }
  return verdict;
}

/** POST /me/uploads/verify: the front end calls this after the PUT so the person hears about a bad file straight away. */
export async function verifyOwnUpload(deps: Deps, userId: string, input: unknown) {
  const { key } = parse(z.object({ key: z.string().max(300) }), input);
  if (!key.startsWith(`customers/${userId}/`)) throw new AppError(400, 'BAD_REQUEST', 'Invalid upload');
  const verdict = await verifyStoredUpload(deps.storage, key);
  if (!verdict) throw new AppError(404, 'NOT_FOUND', 'The file was not uploaded. Please try again.');
  if (!verdict.ok) throw rejected();
  return { key, contentType: verdict.contentType };
}

/** A request may only reference uploads that exist and really are what they claim to be. Bad ones are deleted. */
export async function assertReferenceImagesVerified(deps: Deps, keys: string[]) {
  for (const key of keys) {
    const verdict = await verifyStoredUpload(deps.storage, key);
    if (!verdict) throw new AppError(400, 'BAD_REQUEST', 'A reference image was not uploaded. Please upload it again.');
    if (!verdict.ok) throw rejected();
  }
}

/** Customer uploads are always served as a download with the verified type, never rendered inline from our domain. */
export const safeDownload = (key: string) => ({ attachment: true, contentType: typeFromKey(key) });
