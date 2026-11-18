import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { badRequest } from '../lib/errors';

export const ALLOWED_UPLOAD_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export interface PresignedUpload {
  key: string;
  url: string;
  method: 'PUT';
  headers: Record<string, string>;
  expiresInSeconds: number;
}

/** Private object storage. Buckets are never public; access is via short-lived pre-signed URLs. */
export interface FileStorage {
  presignUpload(key: string, contentType: string, contentLength: number): Promise<PresignedUpload>;
  presignDownload(key: string, expiresInSeconds?: number, options?: DownloadOptions): Promise<string>;
  /** The size and first bytes of a stored object, or undefined when there is none. Used to verify what was uploaded. */
  inspect(key: string): Promise<StoredObjectInfo | undefined>;
  /** Deletes an object (a rejected upload). No error when it is already gone. */
  remove(key: string): Promise<void>;
}

export interface StoredObjectInfo {
  size: number;
  /** Content-Type the object was stored with (what the uploader declared). */
  contentType?: string;
  /** The first bytes (at most SIGNATURE_BYTES), enough to recognise the file type. */
  head: Uint8Array;
}

/** What the download link makes the browser do. Customer uploads are untrusted: serve them as downloads of a known type. */
export interface DownloadOptions {
  /** Content-Disposition: attachment, so a file is never rendered as a page on our origin. */
  attachment?: boolean;
  /** Content-Type forced on the response (the verified type, not what the uploader declared). */
  contentType?: string;
}

const HEAD_BYTES = 12;

export function assertUploadAllowed(contentType: string, contentLength: number) {
  if (!ALLOWED_UPLOAD_TYPES[contentType]) throw badRequest('Unsupported file type. Use JPEG, PNG, WebP or PDF.');
  if (!(contentLength > 0 && contentLength <= MAX_UPLOAD_BYTES)) throw badRequest('File must be between 1 byte and 10 MB');
}

export class S3FileStorage implements FileStorage {
  constructor(
    private readonly bucket: string,
    private readonly client = new S3Client({}),
  ) {}

  async presignUpload(key: string, contentType: string, contentLength: number): Promise<PresignedUpload> {
    assertUploadAllowed(contentType, contentLength);
    const cmd = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
      ContentLength: contentLength,
      // No SSE header: the bucket's default encryption applies RootsLocker's customer-managed KMS key.
    });
    const expiresInSeconds = 300;
    const url = await getSignedUrl(this.client, cmd, {
      expiresIn: expiresInSeconds,
      signableHeaders: new Set(['content-type', 'content-length']),
    });
    return {
      key,
      url,
      method: 'PUT',
      headers: { 'content-type': contentType },
      expiresInSeconds,
    };
  }

  presignDownload(key: string, expiresInSeconds = 300, options: DownloadOptions = {}) {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ...(options.attachment ? { ResponseContentDisposition: 'attachment' } : {}),
        ...(options.contentType ? { ResponseContentType: options.contentType } : {}),
      }),
      { expiresIn: expiresInSeconds },
    );
  }

  async inspect(key: string): Promise<StoredObjectInfo | undefined> {
    try {
      const meta = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      const size = meta.ContentLength ?? 0;
      if (size === 0) return { size, contentType: meta.ContentType, head: new Uint8Array() };
      const part = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key, Range: `bytes=0-${HEAD_BYTES - 1}` }));
      return { size, contentType: meta.ContentType, head: (await part.Body?.transformToByteArray()) ?? new Uint8Array() };
    } catch (err) {
      const name = (err as { name?: string }).name;
      if (name === 'NotFound' || name === 'NoSuchKey') return undefined;
      throw err;
    }
  }

  async remove(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

/**
 * LOCAL DEVELOPMENT ONLY: "pre-signs" URLs that point at the local API server, which stores
 * files under backend/.local-data/uploads. Tokens are HMAC-signed so the local flow mirrors S3.
 */
export class LocalFileStorage implements FileStorage {
  constructor(
    private readonly baseUrl: string,
    private readonly sign: (key: string, exp: number) => string,
    /** Where the local API server keeps uploaded files (same default as local/server.ts). */
    private readonly dir = resolve(process.env.LOCAL_UPLOAD_DIR ?? '.local-data/uploads'),
  ) {}

  private file(key: string) {
    return join(this.dir, key.replace(/\//g, '__'));
  }

  async inspect(key: string): Promise<StoredObjectInfo | undefined> {
    const file = this.file(key);
    if (!existsSync(file)) return undefined;
    const bytes = readFileSync(file);
    const typeFile = `${file}.type`;
    return { size: bytes.length, contentType: existsSync(typeFile) ? readFileSync(typeFile, 'utf8') : undefined, head: new Uint8Array(bytes.subarray(0, HEAD_BYTES)) };
  }

  async remove(key: string) {
    for (const f of [this.file(key), `${this.file(key)}.type`]) if (existsSync(f)) unlinkSync(f);
  }

  async presignUpload(key: string, contentType: string, contentLength: number): Promise<PresignedUpload> {
    assertUploadAllowed(contentType, contentLength);
    const exp = Date.now() + 300_000;
    return {
      key,
      url: `${this.baseUrl}/__local-files/${encodeURIComponent(key)}?exp=${exp}&sig=${this.sign(key, exp)}`,
      method: 'PUT',
      headers: { 'content-type': contentType },
      expiresInSeconds: 300,
    };
  }

  async presignDownload(key: string, expiresInSeconds = 300, _options: DownloadOptions = {}) {
    const exp = Date.now() + expiresInSeconds * 1000;
    return `${this.baseUrl}/__local-files/${encodeURIComponent(key)}?exp=${exp}&sig=${this.sign(key, exp)}`;
  }
}
