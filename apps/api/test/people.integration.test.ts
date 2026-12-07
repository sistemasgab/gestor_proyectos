import { expect, it } from 'vitest';
import {
  cookie,
  ctx,
  db,
  ownedBoardFixture,
  seed,
} from './support/integration.js';

async function person(address: string, name: string) {
  const user = await seed(address, 'member');
  await db.user.update({ where: { id: user.id }, data: { name } });
  return user;
}
async function fixture() {
  const { admin, member, workspace, board } = await ownedBoardFixture();
  await db.user.update({ where: { id: member.id }, data: { name: 'Owner' } });
  await db.user.update({ where: { id: admin.id }, data: { name: 'Admin' } });
  const viewer = await person('viewer@test.local', 'Viewer');
  const peer = await person('peer@test.local', 'Peer');
  const banned = await person('banned@test.local', 'Banned');
  const outsider = await person('outsider@test.local', 'Outsider');
  await db.workspaceMember.createMany({
    data: [viewer, peer, banned].map((u) => ({
      workspaceId: workspace.id,
      userId: u.id,
      role: 'member' as const,
    })),
  });
  await db.boardMember.createMany({
    data: [viewer, banned].map((u) => ({
      boardId: board.id,
      userId: u.id,
      role: 'viewer' as const,
    })),
  });
  // Board membership alone grants nothing once the user left the workspace.
  await db.boardMember.create({
    data: { boardId: board.id, userId: outsider.id, role: 'editor' },
  });
  await db.user.update({ where: { id: banned.id }, data: { banned: true } });
  return { admin, member, viewer, peer, outsider, board };
}
const people = (boardId: string, session: string, query = '') =>
  ctx.http.get(`/v1/boards/${boardId}/people${query}`).set('Cookie', session);

it('lists the active people who can view a private board, by name, without emails', async () => {
  const { member, viewer, outsider, board } = await fixture();
  for (const address of ['member@test.local', 'viewer@test.local']) {
    const res = await people(board.id, await cookie(address)).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    // Global admins and non-board workspace members are not on a private board.
    expect(res.body).toEqual({
      items: [
        { id: member.id, name: 'Owner' },
        { id: viewer.id, name: 'Viewer' },
      ],
      nextCursor: null,
    });
  }
  // Same denial as other board reads for non-viewers.
  await people(board.id, await cookie(outsider.email)).expect(404);
  await people(board.id, await cookie('peer@test.local')).expect(404);
  await people(board.id, await cookie('member@test.local'), '?limit=0').expect(
    400,
  );
});

it('includes workspace members on a workspace-visible board and pages by name', async () => {
  const { admin, member, viewer, peer, board } = await fixture();
  await db.board.update({
    where: { id: board.id },
    data: { visibility: 'workspace' },
  });
  // Equal names are ordered by id.
  await db.user.update({ where: { id: viewer.id }, data: { name: 'Peer' } });
  const session = await cookie('peer@test.local');
  // Ask the database for the id order so the test follows its collation.
  const [first, second] = await db.user.findMany({
    where: { id: { in: [peer.id, viewer.id] } },
    orderBy: { id: 'asc' },
  });
  // The global admin is listed here only as a workspace member.
  const expected = [
    { id: admin.id, name: 'Admin' },
    { id: member.id, name: 'Owner' },
    { id: first!.id, name: 'Peer' },
    { id: second!.id, name: 'Peer' },
  ];
  const seen: unknown[] = [];
  let cursor: string | null = '';
  for (let pages = 0; cursor !== null; pages++) {
    const { body }: { body: { items: unknown[]; nextCursor: string | null } } =
      await people(
        board.id,
        session,
        '?limit=2' + (cursor ? '&cursor=' + cursor : ''),
      ).expect(200);
    seen.push(...body.items);
    cursor = body.nextCursor;
    expect(pages).toBeLessThan(2);
  }
  expect(seen).toEqual(expected);
  // A cursor names its board; reuse elsewhere is rejected.
  const one = await people(board.id, session, '?limit=1').expect(200);
  expect(one.body.items).toEqual([expected[0]]);
  const other = await db.board.create({
    data: {
      name: 'Other',
      workspaceId: board.workspaceId,
      ownerId: member.id,
      visibility: 'workspace',
    },
  });
  await people(other.id, session, '?cursor=' + one.body.nextCursor).expect(400);
});

it('hides people on archived boards like other board reads', async () => {
  const { board } = await fixture();
  await db.board.update({
    where: { id: board.id },
    data: { archivedAt: new Date() },
  });
  await people(board.id, await cookie('viewer@test.local')).expect(404);
  await people(board.id, await cookie('member@test.local')).expect(200);
});

it('lists only the people who can still view an archived board', async () => {
  const { member, viewer, board } = await fixture();
  // Workspace visibility would otherwise list every workspace member.
  await db.board.update({
    where: { id: board.id },
    data: { visibility: 'workspace' },
  });
  await db.boardMember.update({
    where: { boardId_userId: { boardId: board.id, userId: viewer.id } },
    data: { role: 'owner' },
  });
  const expected = {
    items: [
      { id: member.id, name: 'Owner' },
      { id: viewer.id, name: 'Viewer' },
    ],
    nextCursor: null,
  };
  await db.board.update({
    where: { id: board.id },
    data: { archivedAt: new Date() },
  });
  const res = await people(board.id, await cookie('member@test.local'));
  expect(res.body).toEqual(expected);
  // Same for an archived workspace, read by a global admin.
  await db.board.update({
    where: { id: board.id },
    data: { archivedAt: null },
  });
  await db.workspace.update({
    where: { id: board.workspaceId },
    data: { archivedAt: new Date() },
  });
  const asAdmin = await people(board.id, await cookie('admin@test.local'));
  expect(asAdmin.body).toEqual(expected);
});

it('rejects a cursor naming someone outside the roster like a missing one', async () => {
  const { outsider, peer, board } = await fixture();
  const session = await cookie('member@test.local');
  const scope = 'board-people:' + board.id;
  const forge = (id: string) =>
    Buffer.from(JSON.stringify([scope, id])).toString('base64url');
  // The outsider exists; peer is a workspace member but not on this board.
  const foreign = await people(
    board.id,
    session,
    '?cursor=' + forge(outsider.id),
  );
  const notOnBoard = await people(
    board.id,
    session,
    '?cursor=' + forge(peer.id),
  );
  const unknown = await people(
    board.id,
    session,
    '?cursor=' + forge('a'.repeat(32)),
  );
  expect(foreign.status).toBe(400);
  expect(notOnBoard.status).toBe(400);
  expect(unknown.status).toBe(400);
  expect(foreign.body).toEqual(unknown.body);
  expect(notOnBoard.body).toEqual(unknown.body);
  // A cursor the endpoint issued still pages.
  const first = await people(board.id, session, '?limit=1').expect(200);
  const next = await people(
    board.id,
    session,
    '?limit=1&cursor=' + first.body.nextCursor,
  ).expect(200);
  expect(next.body.items).toHaveLength(1);
  expect(next.body.items).not.toEqual(first.body.items);
});
