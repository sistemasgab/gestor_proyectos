import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  NotFound,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'node:crypto';
import type { Env } from '../env.js';

// Signed URLs are short-lived: long enough to start a 25 MB transfer, short enough
// that a leaked link (browser history, logs) is useless soon after.
export const SIGNED_URL_TTL_SECONDS = 300;

export interface PresignedUpload {
  url: string;
  method: 'PUT';
  headers: Record<string, string>;
  expiresAt: string;
}
export interface PresignedDownload {
  url: string;
  expiresAt: string;
}
export interface StoredObject {
  size: number;
  contentType: string | undefined;
  etag: string | undefined;
}
// Storage port: the API signs transfers; binaries never pass through it.
export interface FileStorage {
  readonly bucket: string;
  presignUpload(input: {
    key: string;
    contentType: string;
    size: number;
  }): Promise<PresignedUpload>;
  presignDownload(input: {
    key: string;
    fileName: string;
    contentType: string;
  }): Promise<PresignedDownload>;
  head(key: string): Promise<StoredObject | null>;
  // Server-side copy that succeeds only while the source still has `ifMatch` as its
  // ETag; false when the source changed or vanished.
  copy(input: { from: string; to: string; ifMatch: string }): Promise<boolean>;
  remove(key: string): Promise<void>;
}

const expiry = () =>
  new Date(Date.now() + SIGNED_URL_TTL_SECONDS * 1000).toISOString();

// RFC 6266: an ASCII fallback plus the exact UTF-8 name (RFC 5987 encoding).
export function contentDisposition(fileName: string) {
  const fallback = fileName.replace(/[^\x20-\x7e]|["\\]/g, '_');
  const encoded = encodeURIComponent(fileName).replace(
    /['()*!]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

export interface S3Config {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}
export class S3FileStorage implements FileStorage {
  readonly bucket: string;
  private readonly client: S3Client;
  constructor(config: S3Config) {
    this.bucket = config.bucket;
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
      forcePathStyle: true,
      // Default checksums add query parameters a browser PUT cannot satisfy.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      // Bound storage calls so a hung endpoint cannot hold a request open.
      requestHandler: {
        connectionTimeout: 2000,
        requestTimeout: 10000,
        // Without this, an exceeded requestTimeout only logs a warning.
        throwOnRequestTimeout: true,
      },
    });
  }
  async presignUpload({
    key,
    contentType,
    size,
  }: {
    key: string;
    contentType: string;
    size: number;
  }) {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
      ContentLength: size,
    });
    // Signing type and length makes storage reject any other upload.
    const url = await getSignedUrl(this.client, command, {
      expiresIn: SIGNED_URL_TTL_SECONDS,
      signableHeaders: new Set(['content-type', 'content-length']),
    });
    return {
      url,
      method: 'PUT' as const,
      headers: { 'Content-Type': contentType },
      expiresAt: expiry(),
    };
  }
  async presignDownload({
    key,
    fileName,
    contentType,
  }: {
    key: string;
    fileName: string;
    contentType: string;
  }) {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ResponseContentType: contentType,
      ResponseContentDisposition: contentDisposition(fileName),
    });
    const url = await getSignedUrl(this.client, command, {
      expiresIn: SIGNED_URL_TTL_SECONDS,
    });
    return { url, expiresAt: expiry() };
  }
  async head(key: string) {
    try {
      const head = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return {
        size: head.ContentLength ?? 0,
        contentType: head.ContentType,
        etag: head.ETag,
      };
    } catch (error) {
      if (
        error instanceof NotFound ||
        (error instanceof S3ServiceException &&
          error.$metadata.httpStatusCode === 404)
      )
        return null;
      throw error;
    }
  }
  async copy({
    from,
    to,
    ifMatch,
  }: {
    from: string;
    to: string;
    ifMatch: string;
  }) {
    try {
      await this.client.send(
        new CopyObjectCommand({
          Bucket: this.bucket,
          Key: to,
          CopySource: `${this.bucket}/${encodeURIComponent(from).replace(/%2F/g, '/')}`,
          CopySourceIfMatch: ifMatch,
        }),
      );
      return true;
    } catch (error) {
      if (
        error instanceof S3ServiceException &&
        [404, 412].includes(error.$metadata.httpStatusCode ?? 0)
      )
        return false;
      throw error;
    }
  }
  async remove(key: string) {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }
}

export function createFileStorage(env: Env): FileStorage | undefined {
  const {
    S3_ENDPOINT: endpoint,
    S3_BUCKET: bucket,
    S3_ACCESS_KEY_ID: accessKeyId,
    S3_SECRET_ACCESS_KEY: secretAccessKey,
  } = env;
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey)
    return undefined;
  return new S3FileStorage({
    endpoint,
    region: env.S3_REGION,
    bucket,
    accessKeyId,
    secretAccessKey,
  });
}

// In-memory double for tests: `put` stands in for the browser's direct upload.
export class MemoryFileStorage implements FileStorage {
  readonly objects = new Map<string, StoredObject>();
  private readonly signed = new Set<string>();
  constructor(readonly bucket: string) {}
  put(key: string, size: number, contentType: string) {
    this.objects.set(key, { size, contentType, etag: randomUUID() });
  }
  // Tests learn a file's key from the upload the API signed for it.
  keyOf(fileId: string) {
    const key = [...this.signed].find((k) => k.endsWith('/' + fileId));
    if (!key) throw new Error('No upload was signed for ' + fileId);
    return key;
  }
  async presignUpload({
    key,
    contentType,
  }: {
    key: string;
    contentType: string;
    size: number;
  }) {
    this.signed.add(key);
    return {
      url: `https://storage.test/${this.bucket}/${key}?signature=upload`,
      method: 'PUT' as const,
      headers: { 'Content-Type': contentType },
      expiresAt: expiry(),
    };
  }
  async presignDownload({ key }: { key: string }) {
    return {
      url: `https://storage.test/${this.bucket}/${key}?signature=download`,
      expiresAt: expiry(),
    };
  }
  async head(key: string) {
    return this.objects.get(key) ?? null;
  }
  async copy({
    from,
    to,
    ifMatch,
  }: {
    from: string;
    to: string;
    ifMatch: string;
  }) {
    const source = this.objects.get(from);
    if (!source || source.etag !== ifMatch) return false;
    this.objects.set(to, { ...source });
    return true;
  }
  async remove(key: string) {
    this.objects.delete(key);
  }
}
