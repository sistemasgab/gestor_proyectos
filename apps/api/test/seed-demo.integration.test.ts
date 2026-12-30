import { expect, it } from 'vitest';
import { DEMO_BOARD, seedDemo } from '../src/seed/demo.js';
import { ctx, db, login, password } from './support/integration.js';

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
