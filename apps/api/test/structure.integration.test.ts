import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  cookie,
  ctx,
  db,
  ownedBoardFixture,
  seed,
} from './support/integration.js';

function client(session: string) {
  return {
    post: (path: string, data: object) =>
      ctx.http
        .post('/v1/' + path)
        .set('Cookie', session)
        .send(data),
    patch: (path: string, data: object) =>
      ctx.http
        .patch('/v1/' + path)
        .set('Cookie', session)
        .send(data),
    get: (path: string) => ctx.http.get('/v1/' + path).set('Cookie', session),
    delete: (path: string) =>
      ctx.http.delete('/v1/' + path).set('Cookie', session),
  };
}

it.each(['groups', 'columns'] as const)(
  'orders, edits and archives %s',
  async (kind) => {
    const { board, session } = await ownedBoardFixture();
    const api = client(session),
      list = 'boards/' + board.id + '/' + kind;
    const fields = (name: string) =>
      kind === 'groups'
        ? { name }
        : { title: name, type: 'text', settings: {} };
    const first = (await api.post(list, fields('First')).expect(201)).body;
    const last = (await api.post(list, fields('Last')).expect(201)).body;
    const middle = (
      await api
        .post(list, {
          ...fields('Middle'),
          placement: { afterId: first.id, beforeId: last.id },
        })
        .expect(201)
    ).body;
    const path = kind + '/' + last.id;
    await api
      .post(list, {
        ...fields('Stale'),
        placement: { afterId: first.id, beforeId: last.id },
      })
      .expect(409);
    await api
      .post(list, {
        ...fields('Unknown'),
        placement: { afterId: randomUUID() },
      })
      .expect(404);
    const changes =
      kind === 'groups' ? { name: 'Moved', color: 'blue' } : { title: 'Moved' };
    const moved = await api
      .patch(path, { ...changes, placement: { beforeId: first.id } })
      .expect(200);
    expect(moved.body).toMatchObject(changes);
    const page = await api.get(list).query({ limit: 2 }).expect(200);
    expect(page.body.items.map((x: { id: string }) => x.id)).toEqual([
      last.id,
      first.id,
    ]);
    expect(
      (await api.get(list).query({ cursor: page.body.nextCursor }).expect(200))
        .body.items,
    ).toEqual([middle]);
    await api.patch(path, { placement: { afterId: last.id } }).expect(409);
    await api.delete(path).expect(204);
    await api.delete(path).expect(204);
    expect((await api.get(list).expect(200)).body.items).toEqual([
      first,
      middle,
    ]);
    await api
      .post(list, {
        ...fields('Archived neighbor'),
        placement: { beforeId: last.id },
      })
      .expect(409);
    await api.patch(path, { ...changes, archived: false }).expect(409);
    await api.patch(path, { archived: false }).expect(200);
    await api.patch(path, { archived: true }).expect(200);
  },
);

it('pages by fractional key bytes and breaks position ties by UUID', async () => {
  const { board, session } = await ownedBoardFixture();
  const ids = [randomUUID(), randomUUID(), randomUUID()].sort();
  await db.group.createMany({
    data: [
      { id: ids[2], position: 'a0A' },
      { id: ids[0], position: 'a0a' },
      { id: ids[1], position: 'a0A' },
    ].map((row) => ({ ...row, boardId: board.id, name: 'Group' })),
  });
  const api = client(session),
    list = 'boards/' + board.id + '/groups';
  const first = (await api.get(list).query({ limit: 1 }).expect(200)).body;
  expect(first.items[0].id).toBe(ids[1]);
  await api.delete('groups/' + ids[1]).expect(204);
  const rest = (
    await api.get(list).query({ cursor: first.nextCursor }).expect(200)
  ).body;
  expect(rest.items.map((row: { id: string }) => row.id)).toEqual([
    ids[2],
    ids[0],
  ]);
});

it('validates column settings against the immutable type', async () => {
  const { board, session } = await ownedBoardFixture();
  const api = client(session),
    list = 'boards/' + board.id + '/columns';
  const data = { title: 'Cost', type: 'number' };
  await api.post(list, { ...data, settings: { decimals: 8 } }).expect(400);
  const { body } = await api
    .post(list, { ...data, settings: { decimals: 2 } })
    .expect(201);
  const path = 'columns/' + body.id;
  await api.patch(path, { type: 'text' }).expect(400);
  await api.patch(path, { settings: { labels: [] } }).expect(400);
  expect(
    (await api.patch(path, { settings: { unit: 'USD' } }).expect(200)).body
      .settings,
  ).toEqual({ unit: 'USD' });
});

it('moves items within and across active groups on the same board', async () => {
  const { board, member, session, workspace, admin } =
    await ownedBoardFixture();
  const api = client(session),
    base = 'boards/' + board.id;
  const group = (
    await api.post(base + '/groups', { name: 'Source' }).expect(201)
  ).body;
  const target = (
    await api.post(base + '/groups', { name: 'Target' }).expect(201)
  ).body;
  const create = (groupId: string) =>
    api.post(base + '/items', { groupId, name: 'Task' }).expect(201);
  const item = (await create(group.id)).body,
    anchor = (await create(target.id)).body;
  const path = 'items/' + item.id;
  expect((await api.get(path).expect(200)).body.createdById).toBe(admin.id);
  await api.patch(path, { placement: { afterId: anchor.id } }).expect(404);
  const moved = await api
    .patch(path, {
      name: 'Moved',
      groupId: target.id,
      placement: { beforeId: anchor.id },
    })
    .expect(200);
  expect(moved.body).toMatchObject({ name: 'Moved', groupId: target.id });
  expect(moved.body.position < anchor.position).toBe(true);
  expect(
    (await api.patch(path, { placement: { afterId: anchor.id } }).expect(200))
      .body.position > anchor.position,
  ).toBe(true);
  const other = await db.board.create({
    data: { name: 'Other', workspaceId: workspace.id, ownerId: member.id },
  });
  const foreign = await db.group.create({
    data: { name: 'Foreign', boardId: other.id, position: 'a0' },
  });
  await api.patch(path, { groupId: foreign.id }).expect(404);
  await api.delete('groups/' + group.id).expect(204);
  await api
    .post(base + '/items', { groupId: group.id, name: 'Blocked' })
    .expect(409);
  await api.patch(path, { groupId: group.id }).expect(409);
  await api.delete(path).expect(204);
  await api.delete(path).expect(204);
  await api.patch(path, { name: 'Blocked' }).expect(409);
  await api.patch(path, { archived: false }).expect(200);
  await api.delete('boards/' + board.id).expect(204);
  await api.patch(path, { archived: true }).expect(409);
});

it.each(['viewer', 'commenter', 'editor', 'non-member'] as const)(
  'enforces %s access',
  async (role) => {
    const { board, workspace, session } = await ownedBoardFixture();
    const owner = client(session),
      base = 'boards/' + board.id;
    const group = (
      await owner.post(base + '/groups', { name: 'Group' }).expect(201)
    ).body;
    const item = (
      await owner
        .post(base + '/items', { groupId: group.id, name: 'Task' })
        .expect(201)
    ).body;
    const user = await seed('reader@test.local', 'member');
    if (role !== 'non-member') {
      await db.workspaceMember.create({
        data: { workspaceId: workspace.id, userId: user.id, role: 'member' },
      });
      await db.boardMember.create({
        data: { boardId: board.id, userId: user.id, role },
      });
    }
    const api = client(await cookie(user.email));
    const denial = role === 'non-member' ? 404 : 403;
    const read = role === 'non-member' ? 404 : 200;
    await api.get('items/' + item.id).expect(read);
    await api.get(base + '/groups').expect(read);
    await api.get(base + '/columns').expect(read);
    await api
      .patch('groups/' + group.id, { name: 'Edited' })
      .expect(role === 'editor' ? 200 : denial);
    await api
      .delete('items/' + item.id)
      .expect(role === 'editor' ? 204 : denial);
    await api
      .post(base + '/columns', { title: 'Cost', type: 'number', settings: {} })
      .expect(denial);
  },
);

it('treats a null neighbor as the matching end of the list', async () => {
  const { board, session } = await ownedBoardFixture();
  const api = client(session),
    list = 'boards/' + board.id + '/groups';
  const a = (await api.post(list, { name: 'A' }).expect(201)).body;
  const b = (await api.post(list, { name: 'B' }).expect(201)).body;
  const place = (afterId: string | null, beforeId: string | null) =>
    api.post(list, { name: 'X', placement: { afterId, beforeId } });
  await place(a.id, null).expect(409);
  await place(null, b.id).expect(409);
  await place(null, null).expect(409);
  await place(b.id, null).expect(201);
  await place(null, a.id).expect(201);
  const names = (await api.get(list).expect(200)).body.items.map(
    (g: { name: string }) => g.name,
  );
  expect(names).toEqual(['X', 'A', 'B', 'X']);
});

it('keeps an item archived while its group is archived', async () => {
  const { board, session } = await ownedBoardFixture();
  const api = client(session),
    base = 'boards/' + board.id;
  const group = (await api.post(base + '/groups', { name: 'G' }).expect(201))
    .body;
  const item = (
    await api
      .post(base + '/items', { groupId: group.id, name: 'Task' })
      .expect(201)
  ).body;
  await api.delete('items/' + item.id).expect(204);
  await api.delete('groups/' + group.id).expect(204);
  await api.patch('items/' + item.id, { archived: false }).expect(409);
  await api.patch('groups/' + group.id, { archived: false }).expect(200);
  await api.patch('items/' + item.id, { archived: false }).expect(200);
});

it('keeps an item position when the same group id differs only in case', async () => {
  const { board, session } = await ownedBoardFixture();
  const api = client(session),
    base = 'boards/' + board.id;
  const group = (await api.post(base + '/groups', { name: 'G' }).expect(201))
    .body;
  const first = (
    await api
      .post(base + '/items', { groupId: group.id, name: 'First' })
      .expect(201)
  ).body;
  await api.post(base + '/items', { groupId: group.id, name: 'Second' });
  const moved = (
    await api
      .patch('items/' + first.id, { groupId: group.id.toUpperCase() })
      .expect(200)
  ).body;
  expect(moved.position).toBe(first.position);
});

it.each(['groups', 'columns'] as const)(
  'lists archived %s for maintainers so they can be restored',
  async (kind) => {
    const { board, workspace, session } = await ownedBoardFixture();
    const api = client(session),
      list = 'boards/' + board.id + '/' + kind;
    const fields =
      kind === 'groups'
        ? { name: 'Old' }
        : { title: 'Old', type: 'text', settings: {} };
    const row = (await api.post(list, fields).expect(201)).body;
    await api.delete(kind + '/' + row.id).expect(204);
    expect((await api.get(list).expect(200)).body.items).toEqual([]);
    const archived = (await api.get(list + '?archived=true').expect(200)).body;
    expect(archived.items.map((x: { id: string }) => x.id)).toEqual([row.id]);
    const viewer = await seed('viewer@test.local', 'member');
    await db.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: viewer.id, role: 'member' },
    });
    await db.boardMember.create({
      data: { boardId: board.id, userId: viewer.id, role: 'viewer' },
    });
    await client(await cookie(viewer.email))
      .get(list + '?archived=true')
      .expect(403);
    await api.get(list + '?archived=yes').expect(400);
  },
);
