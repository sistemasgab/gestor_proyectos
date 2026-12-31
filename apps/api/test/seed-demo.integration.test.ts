import { expect, it } from 'vitest';
import { DEMO_BOARD, DEMO_WORKSPACE, seedDemo } from '../src/seed/demo.js';
import { ctx, db, login, password, seed } from './support/integration.js';

const input = {
  admin: { email: 'laura@example.test', name: 'Laura', password },
  member: { email: 'carlos@example.test', name: 'Carlos', password },
  recovery: { email: 'help@example.test', name: 'Help', password },
};
const counts = async () => ({
  users: await db.user.count(),
  workspaces: await db.workspace.count(),
  workspaceMembers: await db.workspaceMember.count(),
  boards: await db.board.count(),
  boardMembers: await db.boardMember.count(),
  groups: await db.group.count(),
  columns: await db.column.count(),
  items: await db.item.count(),
  values: await db.columnValue.count(),
  comments: await db.comment.count(),
});

it('seeds the reference board once and re-runs without duplicating', async () => {
  const first = await seedDemo(db, input);
  const after = await counts();
  expect(after).toMatchObject({
    users: 3,
    workspaces: 1,
    workspaceMembers: 3,
    boards: 1,
    boardMembers: 2,
    groups: 3,
    columns: 6,
    items: 5,
    comments: 2,
  });
  const second = await seedDemo(db, input);
  expect(second.board.id).toBe(first.board.id);
  expect(await counts()).toEqual(after);
  const columns = await db.column.findMany({ orderBy: { position: 'asc' } });
  expect(columns.map((c) => [c.title, c.type])).toEqual([
    ['Responsable', 'people'],
    ['Estado', 'status'],
    ['Prioridad', 'status'],
    ['Fecha', 'date'],
    ['Notas', 'long_text'],
    ['Archivos', 'files'],
  ]);
});

it('lets the seeded member sign in and read the board through the API', async () => {
  const { board } = await seedDemo(db, input);
  const res = await login(input.member.email).expect(200);
  const session = String(res.headers['set-cookie'][0]).split(';')[0]!;
  const detail = await ctx.http
    .get('/v1/boards/' + board.id)
    .set('Cookie', session)
    .expect(200);
  expect(detail.body).toMatchObject({ name: DEMO_BOARD, role: 'editor' });
});

it('refuses to take over an existing identity with another role', async () => {
  await seedDemo(db, input);
  await expect(
    seedDemo(db, { ...input, member: { ...input.admin } }),
  ).rejects.toThrow('Refusing to take over');
});

// A hand-made board with the same name, owned by a user outside the seed.
async function handMadeBoard(
  options: {
    people?: boolean;
    labels?: object[];
    groupArchived?: boolean;
    archived?: boolean;
  } = {},
) {
  const owner = await seed('owner@example.test', 'member');
  const viewer = await seed('viewer@example.test', 'member');
  const workspace =
    (await db.workspace.findFirst({ where: { name: DEMO_WORKSPACE } })) ??
    (await db.workspace.create({ data: { name: DEMO_WORKSPACE } }));
  await db.workspaceMember.createMany({
    data: [owner, viewer].map((u) => ({
      workspaceId: workspace.id,
      userId: u.id,
      role: 'member' as const,
    })),
    skipDuplicates: true,
  });
  const board = await db.board.create({
    data: {
      workspaceId: workspace.id,
      name: DEMO_BOARD,
      ownerId: owner.id,
      archivedAt: options.archived ? new Date() : null,
      members: {
        create: [
          { userId: owner.id, role: 'owner' },
          { userId: viewer.id, role: 'viewer' },
        ],
      },
      groups: {
        create: {
          name: 'Pendientes',
          position: 'a0',
          archivedAt: options.groupArchived ? new Date() : null,
        },
      },
      columns: {
        create: [
          ...(options.people === false
            ? []
            : [{ title: 'Dueño', type: 'people' as const, position: 'a0' }]),
          {
            title: 'Situación',
            type: 'status' as const,
            position: 'a1',
            settings: {
              labels: options.labels ?? [
                { id: 'todo', name: 'Pendiente', color: '#9aa5b1' },
              ],
            },
          },
        ],
      },
    },
  });
  return { board, owner, viewer };
}
const snapshot = async (boardId: string) => ({
  board: await db.board.findUnique({ where: { id: boardId } }),
  groups: await db.group.findMany({ where: { boardId } }),
  columns: await db.column.findMany({ where: { boardId } }),
  items: await db.item.count({ where: { boardId } }),
});
const roles = async (boardId: string) =>
  Object.fromEntries(
    (
      await db.boardMember.findMany({
        where: { boardId },
        include: { user: true },
      })
    ).map((m) => [m.user.email, m.role]),
  );

it('makes the seed admin owner of a reused board and leaves everything else alone', async () => {
  const { board } = await handMadeBoard();
  const before = await snapshot(board.id);
  const result = await seedDemo(db, input);
  expect(result.board.id).toBe(board.id);
  expect(await roles(board.id)).toEqual({
    'owner@example.test': 'owner',
    'viewer@example.test': 'viewer',
    [input.admin.email]: 'owner',
    [input.member.email]: 'editor',
  });
  expect(await snapshot(board.id)).toEqual(before);
  await seedDemo(db, input);
  expect(await snapshot(board.id)).toEqual(before);
});

it('ignores an archived board with the same name', async () => {
  const { board } = await handMadeBoard({ archived: true });
  const result = await seedDemo(db, input);
  expect(result.board.id).not.toBe(board.id);
  expect(await db.board.count({ where: { name: DEMO_BOARD } })).toBe(2);
  expect(await roles(board.id)).toEqual({
    'owner@example.test': 'owner',
    'viewer@example.test': 'viewer',
  });
});

it.each([
  ['no people column', { people: false }],
  ['a status column without labels', { labels: [] }],
  ['no active group', { groupArchived: true }],
])(
  'refuses to reuse a board with %s and does not modify it',
  async (_, options) => {
    const { board } = await handMadeBoard(options);
    const before = await snapshot(board.id);
    const members = await db.workspaceMember.count();
    await expect(seedDemo(db, input)).rejects.toThrow(
      `Board "${DEMO_BOARD}" cannot be reused`,
    );
    expect(await snapshot(board.id)).toEqual(before);
    expect(await roles(board.id)).toEqual({
      'owner@example.test': 'owner',
      'viewer@example.test': 'viewer',
    });
    expect(await db.workspaceMember.count()).toBe(members);
  },
);
