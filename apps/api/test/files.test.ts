import {
  ALLOWED_FILE_MIME_TYPES,
  MAX_FILE_SIZE_BYTES,
  createFileSchema,
} from '@gab/shared';
import { describe, expect, it } from 'vitest';
import { readEnv } from '../src/env.js';
import {
  MemoryFileStorage,
  S3FileStorage,
  contentDisposition,
  createFileStorage,
} from '../src/files/storage.js';

const config = {
  endpoint: 'http://127.0.0.1:58333',
  region: 'auto',
  bucket: 'gab-files',
  accessKeyId: 'local-key',
  secretAccessKey: 'local-secret-value',
};
const local = {
  S3_ENDPOINT: config.endpoint,
  S3_BUCKET: config.bucket,
  S3_ACCESS_KEY_ID: config.accessKeyId,
  S3_SECRET_ACCESS_KEY: config.secretAccessKey,
};

describe('file limits', () => {
  const valid = { name: 'Reporte.pdf', mimeType: 'application/pdf', size: 10 };
  it('accepts allowed documents and images up to the size limit', () => {
    for (const mimeType of ALLOWED_FILE_MIME_TYPES)
      expect(createFileSchema.safeParse({ ...valid, mimeType }).success).toBe(
        true,
      );
    expect(createFileSchema.parse({ ...valid, name: '  a.pdf ' }).name).toBe(
      'a.pdf',
    );
    expect(
      createFileSchema.safeParse({ ...valid, size: MAX_FILE_SIZE_BYTES })
        .success,
    ).toBe(true);
  });
  it('rejects oversize, empty, unlisted types and unsafe names', () => {
    for (const invalid of [
      { size: MAX_FILE_SIZE_BYTES + 1 },
      { size: 0 },
      { size: 1.5 },
      { mimeType: 'image/svg+xml' },
      { mimeType: 'application/x-msdownload' },
      { name: '' },
      { name: 'a/b.pdf' },
      { name: 'a\\b.pdf' },
      { name: 'bad\0.pdf' },
      { name: 'line\nbreak.pdf' },
      { name: 'x'.repeat(256) },
      { extra: true },
    ])
      expect(createFileSchema.safeParse({ ...valid, ...invalid }).success).toBe(
        false,
      );
  });
});

describe('storage configuration', () => {
  it('is optional but all-or-nothing', () => {
    expect(createFileStorage(readEnv({}))).toBeUndefined();
    expect(createFileStorage(readEnv(local))).toBeInstanceOf(S3FileStorage);
    expect(() => readEnv({ S3_BUCKET: 'gab-files' })).toThrow(
      /S3_ACCESS_KEY_ID/,
    );
  });
  it('refuses remote storage in tests', () => {
    expect(() =>
      readEnv({
        ...local,
        NODE_ENV: 'test',
        S3_ENDPOINT: 'https://account.r2.cloudflarestorage.com',
      }),
    ).toThrow(/S3_ENDPOINT/);
    expect(readEnv({ ...local, NODE_ENV: 'test' }).S3_BUCKET).toBe('gab-files');
  });
});

describe('S3 adapter signing', () => {
  const storage = new S3FileStorage(config);
  it('signs a short-lived upload bound to type and size without the secret', async () => {
    const upload = await storage.presignUpload({
      key: 'items/i1/f1',
      contentType: 'application/pdf',
      size: 42,
    });
    const url = new URL(upload.url);
    expect(url.origin).toBe(config.endpoint);
    expect(url.pathname).toBe('/gab-files/items/i1/f1');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe(
      'content-length;content-type;host',
    );
    expect(upload.method).toBe('PUT');
    expect(upload.headers).toEqual({ 'Content-Type': 'application/pdf' });
    expect(upload.url).not.toContain(config.secretAccessKey);
    expect(url.searchParams.has('x-amz-sdk-checksum-algorithm')).toBe(false);
    expect(Date.parse(upload.expiresAt) - Date.now()).toBeLessThanOrEqual(
      300_000,
    );
  });
  it('signs a short-lived download that names the file safely', async () => {
    const download = await storage.presignDownload({
      key: 'items/i1/f1',
      fileName: 'Año "final".pdf',
      contentType: 'application/pdf',
    });
    const url = new URL(download.url);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('response-content-type')).toBe(
      'application/pdf',
    );
    expect(url.searchParams.get('response-content-disposition')).toBe(
      contentDisposition('Año "final".pdf'),
    );
    expect(download.url).not.toContain(config.secretAccessKey);
  });
  it('encodes names for Content-Disposition without header injection', () => {
    expect(contentDisposition('Año "final"\r\n.pdf')).toBe(
      'attachment; filename="A_o _final___.pdf"; ' +
        "filename*=UTF-8''A%C3%B1o%20%22final%22%0D%0A.pdf",
    );
  });
});

describe('memory storage double', () => {
  it('reports uploaded objects and removals', async () => {
    const storage = new MemoryFileStorage('bucket');
    expect(await storage.head('k')).toBeNull();
    const upload = await storage.presignUpload({
      key: 'k',
      contentType: 'text/plain',
      size: 3,
    });
    expect(new URL(upload.url).protocol).toBe('https:');
    storage.put('k', 3, 'text/plain');
    const stored = await storage.head('k');
    expect(stored).toMatchObject({ size: 3, contentType: 'text/plain' });
    await storage.remove('k');
    expect(await storage.head('k')).toBeNull();
  });

  it('copies only while the source still matches the checked ETag', async () => {
    const storage = new MemoryFileStorage('bucket');
    storage.put('a', 3, 'text/plain');
    const { etag } = (await storage.head('a'))!;
    storage.put('a', 3, 'text/plain');
    expect(await storage.copy({ from: 'a', to: 'b', ifMatch: etag! })).toBe(
      false,
    );
    expect(await storage.head('b')).toBeNull();
    const current = (await storage.head('a'))!;
    expect(
      await storage.copy({ from: 'a', to: 'b', ifMatch: current.etag! }),
    ).toBe(true);
    expect(await storage.head('b')).toEqual(current);
  });
});
