import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import type { ColumnType } from '@gab/shared';
import {
  adminEmail,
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
    data: { boardId, name: 'First', position: 'a0A' },
  });
  const makeItem = (name: string, position: string, groupId = group.id) =>
    db.item.create({
      data: { boardId, groupId, createdById: base.member.id, name, position },
    });
  const item = await makeItem('Task %_One', 'a0a');
  async function column(type: ColumnType, board = boardId) {
    const settings =
      type === 'status'
        ? { labels: [{ id: 'ready', name: 'Ready', color: 'green' }] }
        : type === 'dropdown'
          ? { options: [{ id: 'one', label: 'One' }] }
          : {};
    return db.column.create({
      data: { boardId: board, title: type, position: 'a0', type, settings },
    });
  }
  const session = await cookie(base.member.email);
  const patch = (id: string, value: unknown, actor = session) =>
    ctx.http
      .patch('/v1/items/' + item.id + '/columns/' + id)
      .set('Cookie', actor)
      .send({ value });
  const list = (query: object = {}, actor = session) =>
    ctx.http
      .get('/v1/boards/' + boardId + '/items')
      .set('Cookie', actor)
      .query(query);
  return { ...base, group, item, column, patch, list, makeItem };
}

it('sets, replaces and idempotently clears typed values', async () => {
  const f = await fixture();
  const cases: [ColumnType, unknown, unknown][] = [
    ['text', 'short', 42],
    ['long_text', 'note', false],
    ['status', { labelId: 'ready' }, { labelId: 'unknown' }],
    ['dropdown', { optionIds: ['one'] }, { optionIds: ['unknown'] }],
    [
      'people',
      { userIds: [f.admin.id] },
      { userIds: [f.member.id, f.member.id] },
    ],
    ['date', { date: '2026-01-02' }, { date: '2026-02-30' }],
    ['number', { number: 0 }, { number: '0' }],
  ];
  for (const [type, value, invalid] of cases) {
    const c = await f.column(type);
    const row = (await f.patch(c.id, value).expect(200)).body;
    expect(row).toEqual({
      itemId: f.item.id,
      columnId: c.id,
      value,
      updatedById: f.member.id,
      updatedAt: expect.any(String),
    });
    await f.patch(c.id, value).expect(200);
    expect((await f.patch(c.id, invalid).expect(400)).body.code).toBe(
      'VALIDATION_ERROR',
    );
    expect((await f.list().expect(200)).body.items[0].values).toEqual({
      [c.id]: value,
    });
    await f.patch(c.id, null).expect(204);
    await f.patch(c.id, null).expect(204);
    expect((await f.list().expect(200)).body.items[0].values).toEqual({});
  }
  const files = await f.column('files');
  await f.patch(files.id, 'attachment').expect(400);
});

it('checks membership, board scope and archive state before changing values', async () => {
  const f = await fixture(),
    person = await f.column('people');
  const user = await seed('viewer@test.local', 'member'),
    session = await cookie(user.email);
  expect(
    (await f.patch(person.id, { userIds: [user.id] }).expect(409)).body.code,
  ).toBe('CONFLICT');
  await f.patch(person.id, null, session).expect(404);
  await f.list({}, session).expect(404);
  await db.workspaceMember.create({
    data: { workspaceId: f.workspace.id, userId: user.id, role: 'member' },
  });
  await db.boardMember.create({
    data: { boardId: f.board.id, userId: user.id, role: 'viewer' },
  });
  await f.patch(person.id, null, session).expect(403);
  await f.list({}, session).expect(200);
  await f.list({ archived: 'true' }, session).expect(403);
  const other = await db.board.create({
    data: { workspaceId: f.workspace.id, name: 'Other', ownerId: f.member.id },
  });
  const foreign = await f.column('text', other.id);
  await f.patch(foreign.id, 'bad').expect(404);
  const filter = (id: string) => ({
    filter: JSON.stringify([{ columnId: id, op: 'is_empty' }]),
  });
  await f.list(filter(foreign.id)).expect(400);
  await f.patch(person.id, { userIds: [user.id] }).expect(200);
  await db.column.update({
    where: { id: person.id },
    data: { archivedAt: new Date() },
  });
  expect((await f.list().expect(200)).body.items[0].values).toEqual({});
  await f.patch(person.id, null).expect(409);
  await f.list(filter(person.id)).expect(400);
  await db.item.update({
    where: { id: f.item.id },
    data: { archivedAt: new Date() },
  });
  await f.patch((await f.column('text')).id, null).expect(409);
});

it('seeks in byte order across group and item positions and scopes listings', async () => {
  const f = await fixture(),
    second = await db.group.create({
      data: { boardId: f.board.id, name: 'Second', position: 'a0a' },
    });
  const first = await f.makeItem('Task xxOne', 'a0A'),
    last = await f.makeItem('Last', 'a0A', second.id);
  const page = (await f.list({ limit: 1 }).expect(200)).body;
  expect(page.items.map((i: { id: string }) => i.id)).toEqual([first.id]);
  const ids = async (query: object) =>
    (await f.list(query).expect(200)).body.items.map(
      (i: { id: string }) => i.id,
    );
  expect(await ids({ cursor: page.nextCursor })).toEqual([f.item.id, last.id]);
  expect(await ids({ q: '%_oNE' })).toEqual([f.item.id]);
  expect(await ids({ groupId: second.id })).toEqual([last.id]);
  await f.list({ groupId: randomUUID() }).expect(404);
  await db.group.update({
    where: { id: f.group.id },
    data: { archivedAt: new Date() },
  });
  expect(await ids({})).toEqual([last.id]);
  await db.item.update({
    where: { id: f.item.id },
    data: { archivedAt: new Date() },
  });
  expect(await ids({ archived: 'true' })).toEqual([f.item.id]);
});

it('filters typed values with AND, empty checks and actor-relative people', async () => {
  const f = await fixture(),
    empty = await f.makeItem('Empty', 'a1');
  const cases: [ColumnType, unknown, [string, unknown][]][] = [
    ['text', 'One_100%', [['contains', '_100%']]],
    ['long_text', 'Notes', [['contains', 'otes']]],
    ['status', { labelId: 'ready' }, [['any_of', ['ready']]]],
    ['dropdown', { optionIds: ['one'] }, [['any_of', ['other', 'one']]]],
    ['people', { userIds: [f.member.id] }, [['any_of', ['me']]]],
    [
      'date',
      { date: '2026-02-01' },
      [
        ['on', '2026-02-01'],
        ['before', '2026-02-02'],
        ['after', '2026-01-31'],
      ],
    ],
    [
      'number',
      { number: 10 },
      [
        ['eq', 10],
        ['lt', 11],
        ['gt', 9],
      ],
    ],
  ];
  const ids = async (filters: object[]) =>
    (
      await f.list({ filter: JSON.stringify(filters) }).expect(200)
    ).body.items.map((i: { id: string }) => i.id);
  const combined: object[] = [];
  for (const [type, value, ops] of cases) {
    const { id: columnId } = await f.column(type);
    await f.patch(columnId, value).expect(200);
    expect(await ids([{ columnId, op: 'is_empty' }])).toEqual([empty.id]);
    expect(await ids([{ columnId, op: 'is_not_empty' }])).toEqual([f.item.id]);
    for (const [op, value] of ops)
      expect(await ids([{ columnId, op, value }])).toEqual([f.item.id]);
    combined.push({ columnId, op: 'is_not_empty' });
    expect(await ids([...combined, { columnId, op: 'is_empty' }])).toEqual([]);
  }
  await f.list({ filter: '{' }).expect(400);
  const { id: columnId } = await f.column('text');
  for (const clause of [
    { columnId, op: 'eq', value: 1 },
    { columnId: randomUUID(), op: 'is_empty' },
  ])
    await f.list({ filter: JSON.stringify([clause]) }).expect(400);
});

it('rejects NUL search text and cursors replayed under another query', async () => {
  const f = await fixture();
  await f.makeItem('Other', 'a0b');
  const text = await f.column('text');
  await f.list({ q: 'a\0b' }).expect(400);
  await f
    .list({
      filter: JSON.stringify([
        { columnId: text.id, op: 'contains', value: '\0' },
      ]),
    })
    .expect(400);
  const { nextCursor } = (await f.list({ limit: 1 }).expect(200)).body;
  expect(nextCursor).toBeTruthy();
  await f.list({ cursor: nextCursor, q: 'Task' }).expect(400);
  await f.list({ cursor: nextCursor }, await cookie(adminEmail)).expect(400);
});

it('rejects NUL text values and oversized any_of filters', async () => {
  const f = await fixture();
  const text = await f.column('text'),
    long = await f.column('long_text'),
    status = await f.column('status');
  await f.patch(text.id, 'a\0b').expect(400);
  await f.patch(long.id, '\0').expect(400);
  await f.patch(text.id, 'plain').expect(200);
  await f.patch(text.id, null).expect(204);
  const anyOf = (value: string[]) =>
    f.list({
      filter: JSON.stringify([{ columnId: status.id, op: 'any_of', value }]),
    });
  await anyOf(['ready\0']).expect(400);
  await anyOf(Array.from({ length: 51 }, (_, i) => 'l' + i)).expect(400);
  await anyOf(['ready']).expect(200);
});

it('filters by option ids longer than the search text limit', async () => {
  const f = await fixture();
  const labelId = 'x'.repeat(250);
  const status = await db.column.create({
    data: {
      boardId: f.board.id,
      title: 'Long ids',
      position: 'a1',
      type: 'status',
      settings: { labels: [{ id: labelId, name: 'Long', color: 'blue' }] },
    },
  });
  await f.patch(status.id, { labelId }).expect(200);
  const { body } = await f
    .list({
      filter: JSON.stringify([
        { columnId: status.id, op: 'any_of', value: [labelId] },
      ]),
    })
    .expect(200);
  expect(body.items.map((i: { id: string }) => i.id)).toEqual([f.item.id]);
});

it('reads one item with the values of its active columns', async () => {
  const f = await fixture();
  const member = await cookie(f.member.email);
  const read = (actor = member) =>
    ctx.http.get('/v1/items/' + f.item.id).set('Cookie', actor);
  const cases: [ColumnType, unknown][] = [
    ['text', 'short'],
    ['status', { labelId: 'ready' }],
    ['people', { userIds: [f.admin.id] }],
    ['date', { date: '2026-01-02' }],
    ['number', { number: 3 }],
  ];
  const expected: Record<string, unknown> = {};
  for (const [type, value] of cases) {
    const c = await f.column(type);
    await f.patch(c.id, value).expect(200);
    expected[c.id] = value;
  }
  const hidden = await f.column('dropdown');
  await f.patch(hidden.id, { optionIds: ['one'] }).expect(200);
  await db.column.update({
    where: { id: hidden.id },
    data: { archivedAt: new Date() },
  });
  expect((await read().expect(200)).body).toMatchObject({
    id: f.item.id,
    name: 'Task %_One',
    values: expected,
  });
  expect((await read().expect(200)).body.values).toEqual(expected);

  const user = await seed('viewer@test.local', 'member'),
    outsider = await cookie(user.email);
  await read(outsider).expect(404);
  await db.workspaceMember.create({
    data: { workspaceId: f.workspace.id, userId: user.id, role: 'member' },
  });
  await db.boardMember.create({
    data: { boardId: f.board.id, userId: user.id, role: 'viewer' },
  });
  expect((await read(outsider).expect(200)).body.values).toEqual(expected);
});
