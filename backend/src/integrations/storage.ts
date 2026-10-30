import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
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
  presignDownload(key: string, expiresInSeconds?: number): Promise<string>;
}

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

  presignDownload(key: string, expiresInSeconds = 300) {
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: expiresInSeconds });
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
  ) {}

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

  async presignDownload(key: string, expiresInSeconds = 300) {
    const exp = Date.now() + expiresInSeconds * 1000;
    return `${this.baseUrl}/__local-files/${encodeURIComponent(key)}?exp=${exp}&sig=${this.sign(key, exp)}`;
  }
}
