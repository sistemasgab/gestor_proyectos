import { describe, expect, it } from 'vitest';
import { S3FileStorage } from '../src/files/storage.js';
import {
  cookie,
  ctx,
  db,
  fake,
  ownedBoardFixture,
  resetApp,
} from './support/integration.js';

// Runs against the local S3 emulator (docker compose `s3`) when S3_TEST_ENDPOINT is set,
// e.g. S3_TEST_ENDPOINT=http://127.0.0.1:58333. Never point this at real storage.
const endpoint = process.env.S3_TEST_ENDPOINT;
if (endpoint && new URL(endpoint).hostname !== '127.0.0.1')
  throw new Error(
    'S3_TEST_ENDPOINT must point at the local emulator (127.0.0.1)',
  );
const origin = 'http://127.0.0.1:5173';
const storage = endpoint
  ? new S3FileStorage({
      endpoint,
      region: 'auto',
      bucket: process.env.S3_TEST_BUCKET ?? 'gab-files-test',
      accessKeyId: process.env.S3_TEST_ACCESS_KEY_ID ?? 'gab-local',
      secretAccessKey:
        process.env.S3_TEST_SECRET_ACCESS_KEY ?? 'gab-local-secret',
    })
  : undefined;

describe.skipIf(!storage)('S3 emulator', () => {
  const s3 = storage!;
  const body = 'hola, archivo';
  const size = Buffer.byteLength(body);

  it('accepts only the signed upload and serves a signed download', async () => {
    const key = 'test/' + crypto.randomUUID();
    const upload = await s3.presignUpload({
      key,
      contentType: 'text/plain',
      size,
    });
    const put = (headers: Record<string, string>, data = body) =>
      fetch(upload.url, { method: 'PUT', headers, body: data });
    expect((await put({ 'Content-Type': 'image/png' })).ok).toBe(false);
    expect((await put(upload.headers, body + '!')).ok).toBe(false);
    expect(await s3.head(key)).toBeNull();
    expect((await put(upload.headers)).status).toBe(200);
    expect(await s3.head(key)).toMatchObject({
      size,
      contentType: 'text/plain',
    });
    const download = await s3.presignDownload({
      key,
      fileName: 'Nota año.txt',
      contentType: 'text/plain',
    });
    const res = await fetch(download.url);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(body);
    expect(res.headers.get('content-disposition')).toContain(
      "filename*=UTF-8''Nota%20a%C3%B1o.txt",
    );
    await s3.remove(key);
    expect(await s3.head(key)).toBeNull();
  });

  it('allows browser uploads from the local web origin', async () => {
    const upload = await s3.presignUpload({
      key: 'test/' + crypto.randomUUID(),
      contentType: 'text/plain',
      size,
    });
    const res = await fetch(upload.url, {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'PUT',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
    expect(res.ok).toBe(true);
    expect(res.headers.get('access-control-allow-origin')).toBe(origin);
    expect(
      res.headers.get('access-control-allow-methods')?.toUpperCase(),
    ).toContain('PUT');
    expect(
      res.headers.get('access-control-allow-headers')?.toLowerCase(),
    ).toContain('content-type');
  });

  it('copies only while the source still has the checked ETag', async () => {
    const from = 'test/' + crypto.randomUUID(),
      to = 'test/' + crypto.randomUUID();
    const upload = await s3.presignUpload({
      key: from,
      contentType: 'text/plain',
      size,
    });
    const put = (data: string) =>
      fetch(upload.url, { method: 'PUT', headers: upload.headers, body: data });
    expect((await put(body)).status).toBe(200);
    const first = (await s3.head(from))!;
    expect(first.etag).toBeTruthy();
    expect((await put(body.toUpperCase())).status).toBe(200);
    expect(await s3.copy({ from, to, ifMatch: first.etag! })).toBe(false);
    expect(await s3.head(to)).toBeNull();
    const current = (await s3.head(from))!;
    expect(await s3.copy({ from, to, ifMatch: current.etag! })).toBe(true);
    expect(await s3.head(to)).toMatchObject({
      size,
      contentType: 'text/plain',
    });
    await Promise.all([s3.remove(from), s3.remove(to)]);
  });

  it('runs the API upload flow end to end', async () => {
    const base = await ownedBoardFixture();
    resetApp(fake, 30, false, s3);
    const owner = await cookie(base.member.email);
    const group = await db.group.create({
      data: { boardId: base.board.id, name: 'Group', position: 'a0' },
    });
    const item = await db.item.create({
      data: {
        boardId: base.board.id,
        groupId: group.id,
        name: 'Task',
        position: 'a0',
        createdById: base.member.id,
      },
    });
    const { file, upload } = (
      await ctx.http
        .post('/v1/items/' + item.id + '/files')
        .set('Cookie', owner)
        .send({ name: 'nota.txt', mimeType: 'text/plain', size })
        .expect(201)
    ).body;
    await ctx.http
      .post('/v1/files/' + file.id + '/confirm')
      .set('Cookie', owner)
      .expect(409);
    const put = await fetch(upload.url, {
      method: 'PUT',
      headers: upload.headers,
      body,
    });
    expect(put.status).toBe(200);
    await ctx.http
      .post('/v1/files/' + file.id + '/confirm')
      .set('Cookie', owner)
      .expect(200);
    const link = (
      await ctx.http
        .get('/v1/files/' + file.id + '/download')
        .set('Cookie', owner)
        .expect(200)
    ).body;
    expect(await (await fetch(link.url)).text()).toBe(body);
    // The upload URL is still valid, but it only reaches the staging key.
    const overwrite = await fetch(upload.url, {
      method: 'PUT',
      headers: upload.headers,
      body: body.toUpperCase(),
    });
    expect(overwrite.status).toBe(200);
    expect(await (await fetch(link.url)).text()).toBe(body);
    const { key } = await db.file.findUniqueOrThrow({ where: { id: file.id } });
    expect(key).toMatch(
      new RegExp('^items/' + item.id + '/' + file.id + '/[0-9a-f-]{36}$'),
    );
    await ctx.http
      .delete('/v1/files/' + file.id)
      .set('Cookie', owner)
      .expect(204);
    await expect.poll(() => s3.head(key)).toBeNull();
  });
});
