import { MAX_FILE_SIZE_BYTES } from '@gab/shared';
import { expect, it, vi } from 'vitest';
import { MAX_FILES_PER_PARENT } from '../src/files/routes.js';
import {
  cookie,
  ctx,
  db,
  fake,
  logs,
  ownedBoardFixture,
  resetApp,
  seed,
  storage,
} from './support/integration.js';

const pdf = { name: 'Reporte.pdf', mimeType: 'application/pdf', size: 42 };

async function fixture() {
  const base = await ownedBoardFixture();
  const boardId = base.board.id;
  const group = await db.group.create({
    data: { boardId, name: 'Group', position: 'a0' },
  });
  const owner = await cookie(base.member.email);
  const item = (
    await ctx.http
      .post('/v1/boards/' + boardId + '/items')
      .set('Cookie', owner)
      .send({ name: 'Task', groupId: group.id })
      .expect(201)
  ).body;
  async function join(address: string, role?: 'editor' | 'commenter') {
    const user = await seed(address, 'member');
    await db.workspaceMember.create({
      data: { workspaceId: base.workspace.id, userId: user.id, role: 'member' },
    });
    if (role)
      await db.boardMember.create({ data: { boardId, userId: user.id, role } });
    return { user, session: await cookie(address) };
  }
  const create = (body: object, actor = owner, path = '/v1/items/' + item.id) =>
    ctx.http
      .post(path + '/files')
      .set('Cookie', actor)
      .send(body);
  const confirm = (id: string, actor = owner) =>
    ctx.http.post('/v1/files/' + id + '/confirm').set('Cookie', actor);
  const download = (id: string, actor = owner) =>
    ctx.http.get('/v1/files/' + id + '/download').set('Cookie', actor);
  const remove = (id: string, actor = owner) =>
    ctx.http.delete('/v1/files/' + id).set('Cookie', actor);
  const list = (actor = owner, path = '/v1/items/' + item.id, query = {}) =>
    ctx.http
      .get(path + '/files')
      .set('Cookie', actor)
      .query(query);
  async function upload(body = pdf, actor = owner) {
    const { file } = (await create(body, actor).expect(201)).body;
    storage.put(storage.keyOf(file.id), body.size, body.mimeType);
    return (await confirm(file.id, actor).expect(200)).body;
  }
  return {
    ...base,
    owner,
    group,
    item,
    join,
    create,
    confirm,
    download,
    remove,
    list,
    upload,
  };
}

it('uploads through a presigned URL, confirms, lists and downloads', async () => {
  const f = await fixture();
  const created = (await f.create(pdf).expect(201)).body;
  expect(created.file).toMatchObject({
    ...pdf,
    itemId: f.item.id,
    commentId: null,
    columnId: null,
    uploaderId: f.member.id,
    status: 'pending',
  });
  expect(created.file).not.toHaveProperty('key');
  expect(created.file).not.toHaveProperty('bucket');
  expect(created.upload).toMatchObject({
    method: 'PUT',
    headers: { 'Content-Type': 'application/pdf' },
  });
  const id = created.file.id;
  const row = await db.file.findUniqueOrThrow({ where: { id } });
  expect(row).toMatchObject({ bucket: 'test-bucket', boardId: f.board.id });
  expect(row.key).not.toContain('Reporte');
  // Pending files are invisible until confirmed.
  expect((await f.list().expect(200)).body.items).toEqual([]);
  await f.download(id).expect(404);
  // Nothing uploaded, then a mismatched upload: both refuse confirmation.
  await f.confirm(id).expect(409);
  storage.put(row.key, 41, 'application/pdf');
  await f.confirm(id).expect(409);
  storage.put(row.key, 42, 'text/plain');
  await f.confirm(id).expect(409);
  storage.put(row.key, 42, 'application/pdf');
  const ready = (await f.confirm(id).expect(200)).body;
  expect(ready).toMatchObject({ id, status: 'ready' });
  await f.confirm(id).expect(409);
  // Confirmation copies the upload to its final key, out of reach of the
  // still-valid upload URL, and drops the staging object.
  const { key: final } = await db.file.findUniqueOrThrow({ where: { id } });
  expect(final).toMatch(
    new RegExp('^items/' + f.item.id + '/' + id + '/[0-9a-f-]{36}$'),
  );
  expect(row.key).not.toBe(final);
  expect(await storage.head(row.key)).toBeNull();
  const confirmed = await storage.head(final);
  expect(confirmed).toMatchObject({ size: 42, contentType: 'application/pdf' });
  storage.put(row.key, 42, 'application/pdf');
  expect(await storage.head(final)).toEqual(confirmed);
  const page = (await f.list().expect(200)).body;
  expect(page).toEqual({ items: [ready], nextCursor: null });
  const link = (await f.download(id).expect(200)).body;
  expect(link.url).toContain(final);
  expect(Date.parse(link.expiresAt)).toBeGreaterThan(Date.now());
  const activity = (
    await ctx.http
      .get('/v1/items/' + f.item.id + '/activity')
      .set('Cookie', f.owner)
      .expect(200)
  ).body.items;
  expect(activity[0]).toMatchObject({
    action: 'file.added',
    metadata: { fileId: id },
  });
  expect(JSON.stringify(activity)).not.toContain('Reporte');
});

it('keeps confirmed bytes when a concurrent confirmation copies a re-uploaded object', async () => {
  const f = await fixture();
  const { file } = (await f.create(pdf).expect(201)).body;
  const staging = storage.keyOf(file.id);
  storage.put(staging, pdf.size, pdf.mimeType);
  // Confirmation B is held at its storage HEAD, after its pending check, while
  // confirmation A runs to completion and the uploader re-PUTs the staging key.
  const head = storage.head.bind(storage);
  let reached!: () => void;
  let release!: () => void;
  const atHead = new Promise<void>((resolve) => (reached = resolve));
  const gate = new Promise<void>((resolve) => (release = resolve));
  const spy = vi.spyOn(storage, 'head').mockImplementationOnce(async (key) => {
    reached();
    await gate;
    return head(key);
  });
  const copy = vi.spyOn(storage, 'copy');
  try {
    const late = f.confirm(file.id).then((res) => res);
    await atHead;
    await f.confirm(file.id).expect(200);
    const { key } = await db.file.findUniqueOrThrow({
      where: { id: file.id },
    });
    const confirmed = await storage.head(key);
    storage.put(staging, pdf.size, pdf.mimeType);
    release();
    expect((await late).status).toBe(409);
    // B's copy really ran against the re-uploaded object: the 409 comes from the
    // conditional pending -> ready update, not from a refused copy.
    expect(copy).toHaveBeenCalledTimes(2);
    expect(await copy.mock.results[1]?.value).toBe(true);
    // The ready row still points at the bytes A confirmed, and B's copy is gone.
    expect(
      await db.file.findUniqueOrThrow({ where: { id: file.id } }),
    ).toMatchObject({ status: 'ready', key });
    expect(await storage.head(key)).toEqual(confirmed);
    const finals = [...storage.objects.keys()].filter((k) =>
      k.includes(file.id),
    );
    expect(finals.sort()).toEqual([key, staging].sort());
  } finally {
    spy.mockRestore();
    copy.mockRestore();
  }
});

// A transaction may commit even though the client sees an error (e.g. a lost COMMIT
// acknowledgement): the copy must survive whenever the row may reference it.
type Transaction = (operation: unknown, options?: object) => Promise<unknown>;
function failSerializable(after: boolean) {
  const transaction = db.$transaction.bind(db) as unknown as Transaction;
  const spy = vi.spyOn(db, '$transaction');
  spy.mockImplementation((async (operation, options) => {
    const serializable =
      (options as { isolationLevel?: string } | undefined)?.isolationLevel ===
      'Serializable';
    if (!serializable) return transaction(operation, options);
    if (after) await transaction(operation, options);
    throw new Error('Connection lost');
  }) as Transaction as never);
  return spy;
}

it('keeps the confirmed object when an error surfaces after commit', async () => {
  const f = await fixture();
  const { file } = (await f.create(pdf).expect(201)).body;
  storage.put(storage.keyOf(file.id), pdf.size, pdf.mimeType);
  const spy = failSerializable(true);
  try {
    await f.confirm(file.id).expect(500);
  } finally {
    spy.mockRestore();
  }
  const row = await db.file.findUniqueOrThrow({ where: { id: file.id } });
  expect(row.status).toBe('ready');
  expect(await storage.head(row.key)).toMatchObject({ size: pdf.size });
});

it('discards an uncommitted copy unless the row cannot be re-read', async () => {
  const f = await fixture();
  const { file } = (await f.create(pdf).expect(201)).body;
  const staging = storage.keyOf(file.id);
  storage.put(staging, pdf.size, pdf.mimeType);
  const copies = () =>
    [...storage.objects.keys()].filter(
      (k) => k.includes(file.id) && k !== staging,
    );
  const spy = failSerializable(false);
  try {
    // The row still points at staging, so the copy is not referenced: remove it.
    await f.confirm(file.id).expect(500);
    expect(copies()).toEqual([]);
    // Without a re-read the copy may be referenced: keep it and warn.
    const findUnique = db.file.findUnique.bind(db.file);
    const read = vi
      .spyOn(db.file, 'findUnique')
      .mockImplementation(((args: { select?: object }) =>
        args.select
          ? Promise.reject(new Error('Database unavailable'))
          : findUnique(args as never)) as never);
    try {
      await f.confirm(file.id).expect(500);
    } finally {
      read.mockRestore();
    }
  } finally {
    spy.mockRestore();
  }
  const kept = copies();
  expect(kept).toHaveLength(1);
  expect(
    await db.file.findUniqueOrThrow({ where: { id: file.id } }),
  ).toMatchObject({ status: 'pending', key: staging });
  expect(logs).toContain(
    'File confirmation outcome unknown; keeping copied object',
  );
  expect(logs).toContain(kept[0]);
  expect(logs).not.toContain(f.member.email);
});

it('pages ready files oldest first', async () => {
  const f = await fixture();
  const a = await f.upload({ ...pdf, name: 'a.pdf' });
  const b = await f.upload({ ...pdf, name: 'b.pdf' });
  const first = (await f.list(f.owner, undefined, { limit: 1 }).expect(200))
    .body;
  expect(first.items).toEqual([a]);
  const second = (
    await f
      .list(f.owner, undefined, { limit: 1, cursor: first.nextCursor })
      .expect(200)
  ).body;
  expect(second).toEqual({ items: [b], nextCursor: null });
});

it('enforces limits, roles and the files column', async () => {
  const f = await fixture();
  for (const invalid of [
    { size: MAX_FILE_SIZE_BYTES + 1 },
    { size: 0 },
    { mimeType: 'image/svg+xml' },
    { name: 'a/b.pdf' },
  ])
    await f.create({ ...pdf, ...invalid }).expect(400);
  const editor = await f.join('editor@test.local', 'editor');
  const commenter = await f.join('commenter@test.local', 'commenter');
  const outsider = await seed('outsider@test.local', 'member');
  const outside = await cookie(outsider.email);
  await f.create(pdf, commenter.session).expect(403);
  await f.create(pdf, outside).expect(404);
  await f.list(outside).expect(404);
  const { file } = (await f.create(pdf, editor.session).expect(201)).body;
  storage.put(storage.keyOf(file.id), pdf.size, pdf.mimeType);
  // Only the uploader confirms.
  await f.confirm(file.id).expect(403);
  await f.confirm(file.id, outside).expect(404);
  await f.confirm(file.id, editor.session).expect(200);
  await f.download(file.id, commenter.session).expect(200);
  await f.download(file.id, outside).expect(404);
  expect((await f.list(commenter.session).expect(200)).body.items).toHaveLength(
    1,
  );
  const column = (type: 'text' | 'files', position: string) =>
    db.column.create({
      data: { boardId: f.board.id, title: type, type, settings: {}, position },
    });
  const text = await column('text', 'a0');
  const files = await column('files', 'a1');
  await f.create({ ...pdf, columnId: text.id }).expect(400);
  await f.create({ ...pdf, columnId: crypto.randomUUID() }).expect(404);
  const attached = (await f.create({ ...pdf, columnId: files.id }).expect(201))
    .body.file;
  expect(attached.columnId).toBe(files.id);
  storage.put(storage.keyOf(attached.id), pdf.size, pdf.mimeType);
  const inColumn = (await f.create({ ...pdf, columnId: files.id }).expect(201))
    .body.file;
  await db.column.update({
    where: { id: files.id },
    data: { archivedAt: new Date() },
  });
  await f.create({ ...pdf, columnId: files.id }).expect(409);
  // An archived column keeps its files readable but blocks every write.
  storage.put(storage.keyOf(inColumn.id), pdf.size, pdf.mimeType);
  await f.confirm(inColumn.id).expect(409);
  await f.remove(inColumn.id).expect(409);
  await db.column.update({
    where: { id: files.id },
    data: { archivedAt: null },
  });
  await f.confirm(attached.id).expect(200);
  await db.column.update({
    where: { id: files.id },
    data: { archivedAt: new Date() },
  });
  await f.download(attached.id).expect(200);
  await f.remove(attached.id).expect(409);
  expect(await db.file.count({ where: { columnId: files.id } })).toBe(2);
});

it('removes files as uploader or moderator and keeps archived items read-only', async () => {
  const f = await fixture();
  const editor = await f.join('editor@test.local', 'editor');
  const mine = await f.upload(pdf, editor.session);
  const theirs = await f.upload();
  const { key } = await db.file.findUniqueOrThrow({ where: { id: mine.id } });
  // Removing a still-pending file drops its staged upload.
  const staged = (await f.create(pdf, editor.session).expect(201)).body.file;
  const stagedKey = storage.keyOf(staged.id);
  storage.put(stagedKey, pdf.size, pdf.mimeType);
  await f.remove(staged.id, editor.session).expect(204);
  expect(await storage.head(stagedKey)).toBeNull();
  await f.remove(theirs.id, editor.session).expect(403);
  await f.remove(mine.id, editor.session).expect(204);
  expect(await storage.head(key)).toBeNull();
  expect(await db.file.findUnique({ where: { id: mine.id } })).toBeNull();
  await f.remove(mine.id, editor.session).expect(404);
  const activity = (
    await ctx.http
      .get('/v1/items/' + f.item.id + '/activity')
      .set('Cookie', f.owner)
      .expect(200)
  ).body.items;
  expect(activity[0]).toMatchObject({
    action: 'file.removed',
    actorId: editor.user.id,
    metadata: { fileId: mine.id },
  });
  const pending = (await f.create(pdf).expect(201)).body.file;
  await ctx.http
    .patch('/v1/items/' + f.item.id)
    .set('Cookie', f.owner)
    .send({ archived: true })
    .expect(200);
  await f.create(pdf).expect(409);
  storage.put(storage.keyOf(pending.id), pdf.size, pdf.mimeType);
  await f.confirm(pending.id).expect(409);
  await f.remove(theirs.id).expect(409);
  await f.download(theirs.id).expect(200);
  // A revoked or archived board hides its files like any other read.
  await ctx.http
    .delete('/v1/boards/' + f.board.id)
    .set('Cookie', f.owner)
    .expect(204);
  await f.download(theirs.id, editor.session).expect(404);
  await f.list(editor.session).expect(404);
});

it('attaches files to comments and deletes them with the comment', async () => {
  const f = await fixture();
  const editor = await f.join('editor@test.local', 'editor');
  const commenter = await f.join('commenter@test.local', 'commenter');
  const comment = (
    await ctx.http
      .post('/v1/items/' + f.item.id + '/comments')
      .set('Cookie', editor.session)
      .send({ body: 'See attached' })
      .expect(201)
  ).body;
  const path = '/v1/comments/' + comment.id;
  // Authors attach; commenters lack file.write; others cannot attach.
  await f.create(pdf, f.owner, path).expect(403);
  const own = (
    await ctx.http
      .post('/v1/items/' + f.item.id + '/comments')
      .set('Cookie', commenter.session)
      .send({ body: 'Mine' })
      .expect(201)
  ).body;
  await f.create(pdf, commenter.session, '/v1/comments/' + own.id).expect(403);
  await f
    .create({ ...pdf, columnId: crypto.randomUUID() }, editor.session, path)
    .expect(400);
  const { file } = (await f.create(pdf, editor.session, path).expect(201)).body;
  expect(file).toMatchObject({ commentId: comment.id, itemId: null });
  storage.put(storage.keyOf(file.id), pdf.size, pdf.mimeType);
  await f.confirm(file.id, editor.session).expect(200);
  const { key } = await db.file.findUniqueOrThrow({ where: { id: file.id } });
  expect(key).toMatch(
    new RegExp('^comments/' + comment.id + '/' + file.id + '/[0-9a-f-]{36}$'),
  );
  expect(await storage.head(key)).not.toBeNull();
  expect((await f.list(f.owner, path).expect(200)).body.items).toHaveLength(1);
  expect((await f.list().expect(200)).body.items).toEqual([]);
  await f.download(file.id, commenter.session).expect(200);
  await ctx.http.delete(path).set('Cookie', editor.session).expect(204);
  expect(await db.file.count()).toBe(0);
  expect(await storage.head(key)).toBeNull();
  await f.list(f.owner, path).expect(404);
});

it('caps files per item and per comment, pending or ready', async () => {
  const f = await fixture();
  const comment = (
    await ctx.http
      .post('/v1/items/' + f.item.id + '/comments')
      .set('Cookie', f.owner)
      .send({ body: 'Attachments' })
      .expect(201)
  ).body;
  const rows = (parent: object, status: 'pending' | 'ready') =>
    Array.from({ length: MAX_FILES_PER_PARENT / 2 }, () => {
      const id = crypto.randomUUID();
      return {
        ...pdf,
        ...parent,
        id,
        status,
        uploaderId: f.member.id,
        bucket: 'test-bucket',
        key: 'seed/' + id,
      };
    });
  const onItem = { itemId: f.item.id, boardId: f.board.id };
  const onComment = { commentId: comment.id };
  await db.file.createMany({
    data: [
      ...rows(onItem, 'pending').slice(1),
      ...rows(onItem, 'ready'),
      ...rows(onComment, 'pending').slice(1),
      ...rows(onComment, 'ready'),
    ],
  });
  const path = '/v1/comments/' + comment.id;
  // The 20th file still fits on each parent; the 21st is refused.
  await f.create(pdf).expect(201);
  await f.create(pdf, f.owner, path).expect(201);
  for (const res of [
    await f.create(pdf).expect(409),
    await f.create(pdf, f.owner, path).expect(409),
  ])
    expect(res.body).toMatchObject({
      code: 'CONFLICT',
      message: 'File limit reached',
    });
  const count = (where: object) => db.file.count({ where });
  expect(await count({ itemId: f.item.id })).toBe(MAX_FILES_PER_PARENT);
  expect(await count({ commentId: comment.id })).toBe(MAX_FILES_PER_PARENT);
});

it('reports unavailable storage before writing anything', async () => {
  const f = await fixture();
  resetApp(fake, 30, false, null);
  const res = await f.create(pdf).expect(503);
  expect(res.body.code).toBe('SERVICE_UNAVAILABLE');
  expect(await db.file.count()).toBe(0);
});
