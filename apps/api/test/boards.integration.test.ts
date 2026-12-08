import { expect, it } from 'vitest';
import {
  adminEmail,
  email,
  seed,
  cookie,
  ctx,
  db,
  ownedBoardFixture,
} from './support/integration.js';
it('resolves explicit and implicit board access, pagination, archives and revoked workspace access', async () => {
  const root = await seed(adminEmail, 'admin'),
    other = await seed(email, 'member');
  const outsider = await seed('outside@test.local', 'member');
  const a = await cookie(adminEmail),
    b = await cookie(email);
  const workspaceId = (
    await ctx.http
      .post('/v1/workspaces')
      .set('Cookie', a)
      .send({ name: 'Company' })
      .expect(201)
  ).body.id;
  const wm = '/v1/workspaces/' + workspaceId + '/members',
    boards = '/v1/boards';
  await ctx.http
    .post(wm)
    .set('Cookie', a)
    .send({ role: 'member', userId: other.id })
    .expect(201);
  const create = (name: string, visibility: string, c: string) =>
    ctx.http
      .post(boards)
      .set('Cookie', c)
      .send({ workspaceId, name, visibility })
      .expect(201);
  const privateBoard = (await create('Mine', 'private', b)).body;
  const shared = (await create('Shared', 'workspace', a)).body;
  const hidden = (await create('Hidden', 'private', a)).body;
  const path = boards + '/' + privateBoard.id,
    members = path + '/members';
  await ctx.http
    .get(boards + '/bad')
    .set('Cookie', a)
    .expect(400);
  await ctx.http
    .get(boards + '/' + hidden.id)
    .set('Cookie', b)
    .expect(404);
  await ctx.http
    .get(path)
    .set('Cookie', await cookie(outsider.email))
    .expect(404);
  expect(
    (
      await ctx.http
        .get(boards + '/' + shared.id)
        .set('Cookie', b)
        .expect(200)
    ).body,
  ).toMatchObject({ role: 'viewer', capabilities: ['board.view'] });
  const list = (c: string, cursor?: string) =>
    ctx.http
      .get(boards)
      .query({ workspaceId, limit: 1, ...(cursor ? { cursor } : {}) })
      .set('Cookie', c)
      .expect(200);
  const first = (await list(b)).body,
    second = (await list(b, first.nextCursor)).body;
  expect([first.items[0].id, second.items[0].id].sort()).toEqual(
    [privateBoard.id, shared.id].sort(),
  );
  expect(second.nextCursor).toBeNull();
  expect(
    (
      await ctx.http
        .get(boards)
        .query({ workspaceId })
        .set('Cookie', a)
        .expect(200)
    ).body.items,
  ).toHaveLength(3);
  await ctx.http
    .get(boards)
    .query({ workspaceId, cursor: 'malformed!' })
    .set('Cookie', b)
    .expect(400);
  await ctx.http.delete(path).set('Cookie', b).expect(204);
  await ctx.http.get(path).set('Cookie', b).expect(200);
  await ctx.http
    .patch(path)
    .set('Cookie', b)
    .send({ archived: false, name: 'Invalid' })
    .expect(409);
  await ctx.http
    .patch(path)
    .set('Cookie', b)
    .send({ archived: false })
    .expect(200);
  const renamed = await ctx.http
    .patch(path)
    .set('Cookie', b)
    .send({
      name: 'Renamed',
      description: 'Board description',
      visibility: 'workspace',
    })
    .expect(200);
  expect(renamed.body).toMatchObject({
    name: 'Renamed',
    description: 'Board description',
    visibility: 'workspace',
  });
  await ctx.http
    .patch(path)
    .set('Cookie', b)
    .send({ visibility: 'private' })
    .expect(200);
  await ctx.http.get(members).set('Cookie', b).expect(200);
  await ctx.http
    .post(members)
    .set('Cookie', b)
    .send({ userId: outsider.id, role: 'viewer' })
    .expect(409);
  await ctx.http
    .delete(members + '/' + other.id)
    .set('Cookie', a)
    .expect(409);
  await ctx.http
    .patch(members + '/' + other.id)
    .set('Cookie', b)
    .send({ role: 'editor' })
    .expect(409);
  await ctx.http
    .post(members)
    .set('Cookie', b)
    .send({ userId: root.id, role: 'owner' })
    .expect(201);
  for (const role of ['viewer', 'commenter', 'editor']) {
    await ctx.http
      .patch(members + '/' + other.id)
      .set('Cookie', a)
      .send({ role })
      .expect(200);
    expect(
      (
        await ctx.http
          .patch(path)
          .set('Cookie', b)
          .send({ name: 'Denied' })
          .expect(403)
      ).body.code,
    ).toBe('FORBIDDEN');
  }
  await ctx.http
    .delete(members + '/' + other.id)
    .set('Cookie', a)
    .expect(204);
  await ctx.http.get(path).set('Cookie', b).expect(404);
  await ctx.http
    .post(members)
    .set('Cookie', a)
    .send({ userId: other.id, role: 'editor' })
    .expect(201);
  await ctx.http.delete(path).set('Cookie', a).expect(204);
  await ctx.http.get(path).set('Cookie', b).expect(404);
  expect(
    (
      await ctx.http
        .get(boards)
        .query({ workspaceId })
        .set('Cookie', a)
        .expect(200)
    ).body.items.map((x: { id: string }) => x.id),
  ).not.toContain(privateBoard.id);
  await ctx.http.get(path).set('Cookie', a).expect(200);
  await ctx.http
    .patch(path)
    .set('Cookie', a)
    .send({ name: 'Blocked' })
    .expect(409);
  await ctx.http
    .patch(path)
    .set('Cookie', a)
    .send({ archived: false })
    .expect(200);
  await ctx.http
    .delete(wm + '/' + other.id)
    .set('Cookie', a)
    .expect(204);
  await ctx.http.get(path).set('Cookie', b).expect(404);
});

it('retains an owner and a workspace administrator during competing removals', async () => {
  const admin = await seed(adminEmail, 'admin'),
    member = await seed(email, 'member');
  const c = await cookie(adminEmail);
  const workspace = await ctx.http
    .post('/v1/workspaces')
    .set('Cookie', c)
    .send({ name: 'Concurrent changes' })
    .expect(201);
  const workspaceId: string = workspace.body.id;
  const wsMembers = '/v1/workspaces/' + workspaceId + '/members';
  await ctx.http
    .post(wsMembers)
    .set('Cookie', c)
    .send({ userId: member.id, role: 'admin' })
    .expect(201);
  const board = await ctx.http
    .post('/v1/boards')
    .set('Cookie', c)
    .send({ workspaceId, name: 'Board' })
    .expect(201);
  const members = '/v1/boards/' + board.body.id + '/members';
  await ctx.http
    .post(members)
    .set('Cookie', c)
    .send({ userId: member.id, role: 'owner' })
    .expect(201);
  for (const path of [members, wsMembers]) {
    const results = await Promise.all(
      [admin, member].map(({ id }) =>
        ctx.http.delete(path + '/' + id).set('Cookie', c),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([204, 409]);
    expect(
      (await ctx.http.get(path).set('Cookie', c).expect(200)).body.items,
    ).toHaveLength(1);
  }
});

it.each(['patch', 'delete'] as const)(
  'ignores stale owners on board member %s',
  async (method) => {
    const { admin, member, workspace, board, session } =
      await ownedBoardFixture();
    await db.boardMember.create({
      data: { boardId: board.id, userId: admin.id, role: 'owner' },
    });
    await db.workspaceMember.delete({
      where: {
        workspaceId_userId: { workspaceId: workspace.id, userId: admin.id },
      },
    });
    const request = ctx.http[method](
      `/v1/boards/${board.id}/members/${member.id}`,
    ).set('Cookie', session);
    if (method === 'patch') request.send({ role: 'viewer' });
    await request.expect(409);
    expect(
      await db.board.findUniqueOrThrow({ where: { id: board.id } }),
    ).toMatchObject({ ownerId: member.id });
  },
);

it('archives a board twice without changing its archive date', async () => {
  const { board, session } = await ownedBoardFixture();
  const path = '/v1/boards/' + board.id;
  const owner = await cookie(email);
  await ctx.http.delete(path).set('Cookie', owner).expect(204);
  const { archivedAt } = await db.board.findUniqueOrThrow({
    where: { id: board.id },
  });
  for (const actor of [owner, session])
    await ctx.http.delete(path).set('Cookie', actor).expect(204);
  expect(
    await db.board.findUniqueOrThrow({ where: { id: board.id } }),
  ).toMatchObject({ archivedAt });
});

it('requires board creators to belong to the workspace, even global admins', async () => {
  await seed(adminEmail, 'admin');
  const outsider = 'outsider-admin@test.local';
  await seed(outsider, 'admin');
  const creator = await cookie(adminEmail);
  const workspace = await ctx.http
    .post('/v1/workspaces')
    .set('Cookie', creator)
    .send({ name: 'Membership required' })
    .expect(201);
  const body = { workspaceId: workspace.body.id, name: 'Board' };
  const res = await ctx.http
    .post('/v1/boards')
    .set('Cookie', await cookie(outsider))
    .send(body)
    .expect(409);
  expect(res.body.code).toBe('CONFLICT');
  expect(
    await db.board.count({ where: { workspaceId: workspace.body.id } }),
  ).toBe(0);
  await ctx.http
    .post('/v1/boards')
    .set('Cookie', creator)
    .send(body)
    .expect(201);
});

it('hands off ownership of an archived board without unarchiving it', async () => {
  const { admin, member, workspace, board, session } =
    await ownedBoardFixture();
  const path = '/v1/boards/' + board.id;
  const wsMember = '/v1/workspaces/' + workspace.id + '/members/' + member.id;
  await ctx.http.delete(path).set('Cookie', session).expect(204);
  await ctx.http.delete(wsMember).set('Cookie', session).expect(409);
  await ctx.http
    .post(path + '/members')
    .set('Cookie', session)
    .send({ userId: admin.id, role: 'owner' })
    .expect(201);
  await ctx.http
    .patch(path)
    .set('Cookie', session)
    .send({ name: 'Renamed' })
    .expect(409);
  await ctx.http.delete(wsMember).set('Cookie', session).expect(204);
  expect(
    await db.board.findUniqueOrThrow({ where: { id: board.id } }),
  ).toMatchObject({ ownerId: admin.id, name: 'Private' });
  expect(
    (await db.board.findUniqueOrThrow({ where: { id: board.id } })).archivedAt,
  ).not.toBeNull();
});

it('reports the effective archive state of a board in its detail', async () => {
  const { workspace, board } = await ownedBoardFixture();
  const owner = await cookie(email);
  const read = async () =>
    (
      await ctx.http
        .get('/v1/boards/' + board.id)
        .set('Cookie', owner)
        .expect(200)
    ).body;
  expect(await read()).toMatchObject({ archived: false, archivedAt: null });
  await db.workspace.update({
    where: { id: workspace.id },
    data: { archivedAt: new Date() },
  });
  expect(await read()).toMatchObject({
    role: 'owner',
    archived: true,
    archivedAt: null,
  });
});
