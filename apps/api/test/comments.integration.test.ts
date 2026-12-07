import { expect, it } from 'vitest';
import {
  cookie,
  ctx,
  db,
  ownedBoardFixture,
  seed,
} from './support/integration.js';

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
  const path = '/v1/items/' + item.id;
  const post = (body: string, actor = owner) =>
    ctx.http
      .post(path + '/comments')
      .set('Cookie', actor)
      .send({ body });
  const edit = (id: string, body: string, actor = owner) =>
    ctx.http
      .patch('/v1/comments/' + id)
      .set('Cookie', actor)
      .send({ body });
  const remove = (id: string, actor = owner) =>
    ctx.http.delete('/v1/comments/' + id).set('Cookie', actor);
  const list = (feed: 'comments' | 'activity', query = {}, actor = owner) =>
    ctx.http
      .get(path + '/' + feed)
      .set('Cookie', actor)
      .query(query);
  const patch = (change: object) =>
    ctx.http.patch(path).set('Cookie', owner).send(change);
  return { ...base, owner, group, item, path, post, edit, remove, list, patch };
}

it('pages comments oldest first and enforces board access and authorship', async () => {
  const f = await fixture();
  const first = (await f.post(' first ').expect(201)).body;
  expect(first).toMatchObject({
    body: 'first',
    authorId: f.member.id,
    itemId: f.item.id,
  });
  const user = await seed('writer@test.local', 'member'),
    actor = await cookie(user.email);
  await f.post('Hidden', actor).expect(404);
  await f.list('comments', {}, actor).expect(404);
  await f.list('activity', {}, actor).expect(404);
  await f.edit(first.id, 'Hidden', actor).expect(404);
  await f.remove(first.id, actor).expect(404);
  await db.workspaceMember.create({
    data: { workspaceId: f.workspace.id, userId: user.id, role: 'member' },
  });
  const membership = { boardId: f.board.id, userId: user.id };
  await db.boardMember.create({ data: { ...membership, role: 'viewer' } });
  await f.post('Denied', actor).expect(403);
  await f.list('comments', {}, actor).expect(200);
  await db.boardMember.update({
    where: { boardId_userId: membership },
    data: { role: 'commenter' },
  });
  await f.edit(first.id, 'Denied', actor).expect(403);
  await f.remove(first.id, actor).expect(403);
  const second = (await f.post('Second', actor).expect(201)).body;
  await f.edit(second.id, 'Denied').expect(403);
  expect(
    (await f.edit(second.id, ' edited ', actor).expect(200)).body.body,
  ).toBe('edited');
  const page = (await f.list('comments', { limit: 1 }).expect(200)).body;
  expect(page.items).toEqual([first]);
  await f.remove(first.id).expect(204);
  const rest = (
    await f.list('comments', { cursor: page.nextCursor }).expect(200)
  ).body;
  expect(rest.items.map((r: { id: string }) => r.id)).toEqual([second.id]);
  expect(rest.nextCursor).toBeNull();
  await f.remove(second.id).expect(204);
  await f.remove(second.id).expect(404);
});

it('rejects invalid bodies and archived item mutations; deletes attachments with the comment', async () => {
  const f = await fixture(),
    comment = (await f.post('Valid').expect(201)).body;
  for (const invalid of ['  ', 'bad\0text', 'x'.repeat(10001)]) {
    await f.post(invalid).expect(400);
    await f.edit(comment.id, invalid).expect(400);
  }
  const attached = (await f.post('Attached').expect(201)).body;
  await db.file.create({
    data: {
      commentId: attached.id,
      uploaderId: f.member.id,
      name: 'note',
      mimeType: 'text/plain',
      size: 1,
      bucket: 'test-bucket',
      key: 'comments/' + attached.id + '/note',
    },
  });
  await f.remove(attached.id).expect(204);
  expect(await db.file.count()).toBe(0);
  await f.patch({ archived: true }).expect(200);
  await f.post('Denied').expect(409);
  await f.edit(comment.id, 'Denied').expect(409);
  await f.list('comments').expect(200);
});

it('records actual item changes once and pages activity newest first', async () => {
  const f = await fixture(),
    boardId = f.board.id;
  const group = await db.group.create({
    data: { boardId, name: 'Other', position: 'a1' },
  });
  const column = await db.column.create({
    data: {
      boardId,
      title: 'Notes',
      type: 'text',
      settings: {},
      position: 'a0',
    },
  });
  const value = (v: string | null) =>
    ctx.http
      .patch(f.path + '/columns/' + column.id)
      .set('Cookie', f.owner)
      .send({ value: v });
  await f.patch({ name: 'Renamed' }).expect(200);
  await f.patch({ name: 'Renamed' }).expect(200);
  await f.patch({ groupId: group.id }).expect(200);
  const sibling = await db.item.create({
    data: {
      name: 'Sibling',
      groupId: group.id,
      boardId,
      position: 'a1',
      createdById: f.member.id,
    },
  });
  const reordered = await f
    .patch({ placement: { afterId: sibling.id } })
    .expect(200);
  expect(reordered.body.position > sibling.position).toBe(true);
  await value('private contents').expect(200);
  await value('private contents').expect(200);
  await value(null).expect(204);
  await value(null).expect(204);
  const comment = (await f.post('Hello').expect(201)).body;
  await ctx.http.delete(f.path).set('Cookie', f.owner).expect(204);
  await ctx.http.delete(f.path).set('Cookie', f.owner).expect(204);
  const { archivedAt } = await db.item.findUniqueOrThrow({
    where: { id: f.item.id },
  });
  const rearchived = await f.patch({ archived: true }).expect(200);
  expect(rearchived.body.archivedAt).toBe(archivedAt?.toISOString());
  await f.patch({ archived: false }).expect(200);
  await f.patch({ archived: false }).expect(200);
  const head = (await f.list('activity', { limit: 3 }).expect(200)).body;
  expect(head.items).toHaveLength(3);
  const tail = (
    await f.list('activity', { cursor: head.nextCursor }).expect(200)
  ).body;
  expect(tail.nextCursor).toBeNull();
  const rows = [...head.items, ...tail.items];
  for (const row of rows)
    expect(row).toMatchObject({
      actorId: f.member.id,
      entityType: 'item',
      entityId: f.item.id,
    });
  expect(rows.map(({ action, metadata }) => [action, metadata])).toEqual([
    ['item.restored', null],
    ['item.archived', null],
    ['comment.created', { commentId: comment.id }],
    ['item.value_cleared', { columnId: column.id }],
    ['item.value_set', { columnId: column.id }],
    ['item.moved', { fromGroupId: f.group.id, toGroupId: group.id }],
    ['item.renamed', null],
    ['item.created', null],
  ]);
});

it('seeks through equal timestamps by id in opposite directions for the two feeds', async () => {
  const f = await fixture();
  const ids = [
    '10000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000002',
  ];
  const createdAt = new Date('2020-01-01T00:00:00.000Z');
  await db.comment.createMany({
    data: ids.map((id) => ({
      id,
      createdAt,
      authorId: f.member.id,
      itemId: f.item.id,
      body: 'Note',
    })),
  });
  await db.activityLog.createMany({
    data: ids.map((id) => ({
      id,
      createdAt,
      actorId: f.member.id,
      entityId: f.item.id,
      entityType: 'item',
      action: 'comment.created',
      metadata: { commentId: id },
    })),
  });
  for (const feed of ['comments', 'activity'] as const) {
    // Activity also includes the newer item.created entry.
    const head = (
      await f.list(feed, { limit: feed === 'comments' ? 1 : 2 }).expect(200)
    ).body;
    expect(head.items.at(-1).id).toBe(feed === 'comments' ? ids[0] : ids[1]);
    const tail = (await f.list(feed, { cursor: head.nextCursor }).expect(200))
      .body;
    expect(tail.items.map((r: { id: string }) => r.id)).toEqual([
      feed === 'comments' ? ids[1] : ids[0],
    ]);
    await f
      .list(feed === 'comments' ? 'activity' : 'comments', {
        cursor: head.nextCursor,
      })
      .expect(400);
  }
});

it('lets only moderators remove comments without attachments while the item, board or workspace is archived', async () => {
  const f = await fixture();
  const editor = await seed('editor@test.local', 'member');
  await db.workspaceMember.create({
    data: { workspaceId: f.workspace.id, userId: editor.id, role: 'member' },
  });
  await db.boardMember.create({
    data: { boardId: f.board.id, userId: editor.id, role: 'editor' },
  });
  const editorCookie = await cookie(editor.email);
  const own = (await f.post('Mine', editorCookie).expect(201)).body;
  const ids = await Promise.all(
    ['One', 'Two', 'Three'].map(
      async (body) => (await f.post(body).expect(201)).body.id as string,
    ),
  );
  // Archived content keeps its files: a comment with attachments stays.
  const attached = (await f.post('Attached').expect(201)).body;
  await db.file.create({
    data: {
      commentId: attached.id,
      uploaderId: f.member.id,
      name: 'note',
      mimeType: 'text/plain',
      size: 1,
      bucket: 'test-bucket',
      key: 'comments/' + attached.id + '/note',
    },
  });
  await f.patch({ archived: true }).expect(200);
  await f.remove(attached.id).expect(409);
  expect(await db.file.count({ where: { commentId: attached.id } })).toBe(1);
  await f.remove(own.id, editorCookie).expect(409);
  await f.remove(ids[0]!).expect(204);
  await db.board.update({
    where: { id: f.board.id },
    data: { archivedAt: new Date() },
  });
  await f.remove(own.id, editorCookie).expect(404);
  await f.remove(ids[1]!, f.session).expect(204);
  await db.workspace.update({
    where: { id: f.workspace.id },
    data: { archivedAt: new Date() },
  });
  await f.remove(ids[2]!).expect(204);
  await f.remove(attached.id).expect(409);
  expect(await db.comment.count({ where: { itemId: f.item.id } })).toBe(2);
  expect(
    (await db.item.findUniqueOrThrow({ where: { id: f.item.id } })).archivedAt,
  ).not.toBeNull();
});
