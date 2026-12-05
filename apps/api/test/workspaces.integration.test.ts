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
it('manages workspace membership without exposing companies or removing their last admin', async () => {
  const root = await seed(adminEmail, 'admin');
  const other = await seed(email, 'member');
  const a = await cookie(adminEmail),
    b = await cookie(email);
  const list = '/v1/workspaces';
  await ctx.http.post(list).set('Cookie', b).send({ name: 'X' }).expect(403);
  const { body: space } = await ctx.http
    .post(list)
    .set('Cookie', a)
    .send({ name: 'Company' })
    .expect(201);
  const path = list + '/' + space.id,
    members = path + '/members';
  expect(
    (await ctx.http.get(list).set('Cookie', b).expect(200)).body.items,
  ).toEqual([]);
  await ctx.http.get(members).set('Cookie', b).expect(404);
  await ctx.http
    .patch(members + '/' + root.id)
    .set('Cookie', a)
    .send({ role: 'member' })
    .expect(409);
  await ctx.http
    .delete(members + '/' + root.id)
    .set('Cookie', a)
    .expect(409);
  await ctx.http
    .post(members)
    .set('Cookie', a)
    .send({ userId: other.id, role: 'member' })
    .expect(201);
  await ctx.http
    .patch(path)
    .set('Cookie', b)
    .send({ name: 'Denied' })
    .expect(403);
  await ctx.http
    .patch(members + '/' + other.id)
    .set('Cookie', a)
    .send({ role: 'admin' })
    .expect(200);
  await ctx.http.get(members).set('Cookie', b).expect(200);
  await ctx.http
    .delete(members + '/' + root.id)
    .set('Cookie', b)
    .expect(204);
  expect(
    (await ctx.http.get(list).set('Cookie', a).expect(200)).body.items.map(
      (x: { id: string }) => x.id,
    ),
  ).toContain(space.id);
  await ctx.http
    .patch(path)
    .set('Cookie', b)
    .send({ name: 'Renamed', archived: true })
    .expect(200);
  expect(
    (await ctx.http.get(list).set('Cookie', a).expect(200)).body.items,
  ).toEqual([]);
  await ctx.http
    .patch(path)
    .set('Cookie', b)
    .send({ name: 'Blocked' })
    .expect(409);
  await ctx.http
    .patch(path)
    .set('Cookie', b)
    .send({ archived: false })
    .expect(200);
  await ctx.http
    .patch(members + '/bad')
    .set('Cookie', b)
    .send({ role: 'admin' })
    .expect(400);
});

it('blocks workspace removal and lists boards needing an ownership transfer', async () => {
  const { member, workspace, board, session } = await ownedBoardFixture();
  const stale = await seed('former@test.local', 'member');
  await db.boardMember.create({
    data: { boardId: board.id, userId: stale.id, role: 'owner' },
  });
  const result = await ctx.http
    .delete(`/v1/workspaces/${workspace.id}/members/${member.id}`)
    .set('Cookie', session)
    .expect(409);
  expect(result.body).toMatchObject({
    code: 'LAST_BOARD_OWNER',
    details: [{ id: board.id, name: board.name }],
  });
  expect(
    await db.workspaceMember.count({
      where: { workspaceId: workspace.id, userId: member.id },
    }),
  ).toBe(1);
  expect(
    await db.boardMember.count({ where: { boardId: board.id, role: 'owner' } }),
  ).toBe(2);
  expect(
    await db.board.findUniqueOrThrow({ where: { id: board.id } }),
  ).toMatchObject({ ownerId: member.id });
});

it('removes board roles permanently and transfers the primary owner to a co-owner', async () => {
  const { admin, member, workspace, board, session } =
    await ownedBoardFixture();
  await db.boardMember.create({
    data: { boardId: board.id, userId: admin.id, role: 'owner' },
  });
  await db.board.create({
    data: {
      workspaceId: workspace.id,
      name: 'Another board',
      ownerId: admin.id,
      members: {
        create: [
          { userId: admin.id, role: 'owner' },
          { userId: member.id, role: 'editor' },
        ],
      },
    },
  });
  const path = `/v1/workspaces/${workspace.id}/members`;
  await ctx.http
    .delete(path + '/' + member.id)
    .set('Cookie', session)
    .expect(204);
  expect(
    await db.boardMember.count({
      where: { userId: member.id, board: { workspaceId: workspace.id } },
    }),
  ).toBe(0);
  expect(
    await db.board.findUniqueOrThrow({ where: { id: board.id } }),
  ).toMatchObject({ ownerId: admin.id });
  await ctx.http
    .post(path)
    .set('Cookie', session)
    .send({ userId: member.id, role: 'member' })
    .expect(201);
  await ctx.http
    .get('/v1/boards/' + board.id)
    .set('Cookie', await cookie(email))
    .expect(404);
});

it('marks resource responses as not cacheable', async () => {
  await seed(adminEmail, 'admin');
  const admin = await cookie(adminEmail);
  const created = await ctx.http
    .post('/v1/workspaces')
    .set('Cookie', admin)
    .send({ name: 'Private data' })
    .expect(201);
  expect(created.headers['cache-control']).toBe('no-store');
  const listed = await ctx.http
    .get('/v1/workspaces')
    .set('Cookie', admin)
    .expect(200);
  expect(listed.headers['cache-control']).toBe('no-store');
});

it('lists only boards the caller may view when blocking a workspace removal', async () => {
  const { member, workspace, board } = await ownedBoardFixture();
  const manager = await seed('manager@test.local', 'member');
  await db.workspaceMember.create({
    data: { workspaceId: workspace.id, userId: manager.id, role: 'admin' },
  });
  const shared = await db.board.create({
    data: {
      name: 'Shared',
      workspaceId: workspace.id,
      ownerId: member.id,
      visibility: 'workspace',
      members: { create: { userId: member.id, role: 'owner' } },
    },
  });
  await db.board.create({
    data: {
      name: 'Archived shared',
      workspaceId: workspace.id,
      ownerId: member.id,
      visibility: 'workspace',
      archivedAt: new Date(),
      members: { create: { userId: member.id, role: 'owner' } },
    },
  });
  const result = await ctx.http
    .delete(`/v1/workspaces/${workspace.id}/members/${member.id}`)
    .set('Cookie', await cookie('manager@test.local'))
    .expect(409);
  expect(result.body).toMatchObject({ code: 'LAST_BOARD_OWNER' });
  expect(result.body.details).toEqual([{ id: shared.id, name: shared.name }]);
  expect(board.visibility).toBe('private');
});

it('removes members from an archived workspace without reactivating it', async () => {
  const { member, workspace, session } = await ownedBoardFixture();
  const leaving = await seed('leaving@test.local', 'member');
  await db.workspaceMember.create({
    data: { workspaceId: workspace.id, userId: leaving.id, role: 'member' },
  });
  await db.workspace.update({
    where: { id: workspace.id },
    data: { archivedAt: new Date() },
  });
  const path = `/v1/workspaces/${workspace.id}/members/`;
  await ctx.http
    .delete(path + leaving.id)
    .set('Cookie', session)
    .expect(204);
  await ctx.http
    .delete(path + member.id)
    .set('Cookie', session)
    .expect(409);
  await ctx.http
    .patch(path + member.id)
    .set('Cookie', session)
    .send({ role: 'admin' })
    .expect(409);
  expect(
    (await db.workspace.findUniqueOrThrow({ where: { id: workspace.id } }))
      .archivedAt,
  ).not.toBeNull();
});

it('hands off board ownership inside an archived workspace before removal', async () => {
  const { admin, member, workspace, board, session } =
    await ownedBoardFixture();
  await db.workspace.update({
    where: { id: workspace.id },
    data: { archivedAt: new Date() },
  });
  const boardPath = `/v1/boards/${board.id}`;
  await ctx.http
    .post(boardPath + '/members')
    .set('Cookie', session)
    .send({ userId: admin.id, role: 'owner' })
    .expect(201);
  await ctx.http
    .patch(boardPath)
    .set('Cookie', session)
    .send({ name: 'Blocked' })
    .expect(409);
  await ctx.http
    .delete(`/v1/workspaces/${workspace.id}/members/${member.id}`)
    .set('Cookie', session)
    .expect(204);
  expect(
    await db.board.findUniqueOrThrow({ where: { id: board.id } }),
  ).toMatchObject({ ownerId: admin.id });
  expect(
    (await db.workspace.findUniqueOrThrow({ where: { id: workspace.id } }))
      .archivedAt,
  ).not.toBeNull();
});
