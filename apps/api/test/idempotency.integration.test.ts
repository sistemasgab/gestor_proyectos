import { describe, expect, it, vi } from 'vitest';
import {
  cookie,
  ctx,
  db,
  fake,
  ownedBoardFixture,
  seed,
} from './support/integration.js';

const HEADER = 'Idempotency-Key';
const REPLAYED = 'idempotent-replayed';

async function fixture() {
  const base = await ownedBoardFixture();
  const boardId = base.board.id;
  const group = await db.group.create({
    data: { boardId, name: 'Group', position: 'a0' },
  });
  const item = await db.item.create({
    data: {
      boardId,
      groupId: group.id,
      createdById: base.member.id,
      name: 'Task',
      position: 'a0',
    },
  });
  return { ...base, group, item };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

interface Route {
  name: string;
  path: (f: Fixture) => string;
  body: (f: Fixture) => Record<string, unknown>;
  changed: (f: Fixture) => Record<string, unknown>;
  count: () => Promise<number>;
}
const routes: Route[] = [
  {
    name: 'workspaces',
    path: () => '/v1/workspaces',
    body: () => ({ name: 'Created' }),
    changed: () => ({ name: 'Other' }),
    count: () => db.workspace.count(),
  },
  {
    name: 'boards',
    path: () => '/v1/boards',
    body: (f) => ({ workspaceId: f.workspace.id, name: 'Created' }),
    changed: (f) => ({ workspaceId: f.workspace.id, name: 'Other' }),
    count: () => db.board.count(),
  },
  {
    name: 'groups',
    path: (f) => `/v1/boards/${f.board.id}/groups`,
    body: () => ({ name: 'Created' }),
    changed: () => ({ name: 'Other' }),
    count: () => db.group.count(),
  },
  {
    name: 'columns',
    path: (f) => `/v1/boards/${f.board.id}/columns`,
    body: () => ({ type: 'text', title: 'Created' }),
    changed: () => ({ type: 'text', title: 'Other' }),
    count: () => db.column.count(),
  },
  {
    name: 'items',
    path: (f) => `/v1/boards/${f.board.id}/items`,
    body: (f) => ({ groupId: f.group.id, name: 'Created' }),
    changed: (f) => ({ groupId: f.group.id, name: 'Other' }),
    count: () => db.item.count(),
  },
  {
    name: 'comments',
    path: (f) => `/v1/items/${f.item.id}/comments`,
    body: () => ({ body: 'Created' }),
    changed: () => ({ body: 'Other' }),
    count: () => db.comment.count(),
  },
];

const create = (
  path: string,
  session: string,
  body: Record<string, unknown>,
  key?: string,
) => {
  const req = ctx.http.post(path).set('Cookie', session);
  return (key === undefined ? req : req.set(HEADER, key)).send(body);
};

describe.each(routes)('POST $name with an Idempotency-Key', (route) => {
  it('replays the stored response instead of creating a second row', async () => {
    const f = await fixture();
    const before = await route.count();
    const first = await create(
      route.path(f),
      f.session,
      route.body(f),
      'key-1',
    ).expect(201);
    expect(first.headers[REPLAYED]).toBeUndefined();
    const second = await create(
      route.path(f),
      f.session,
      route.body(f),
      'key-1',
    ).expect(201);
    expect(second.headers[REPLAYED]).toBe('true');
    expect(second.headers['cache-control']).toBe('no-store');
    expect(second.body).toEqual(first.body);
    expect(await route.count()).toBe(before + 1);
  });

  it('rejects the same key with a different body or route', async () => {
    const f = await fixture();
    await create(route.path(f), f.session, route.body(f), 'key-1').expect(201);
    const changed = await create(
      route.path(f),
      f.session,
      route.changed(f),
      'key-1',
    ).expect(422);
    expect(changed.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    const other = routes.find((r) => r.name !== route.name)!;
    const elsewhere = await create(
      other.path(f),
      f.session,
      other.body(f),
      'key-1',
    ).expect(422);
    expect(elsewhere.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('keeps the current behavior without the header', async () => {
    const f = await fixture();
    const before = await route.count();
    await create(route.path(f), f.session, route.body(f)).expect(201);
    await create(route.path(f), f.session, route.body(f)).expect(201);
    expect(await route.count()).toBe(before + 2);
  });
});

it('writes the item activity once for a replayed item create', async () => {
  const f = await fixture();
  const path = `/v1/boards/${f.board.id}/items`;
  const body = { groupId: f.group.id, name: 'Created' };
  const { body: item } = await create(path, f.session, body, 'k').expect(201);
  await create(path, f.session, body, 'k').expect(201);
  expect(
    await db.activityLog.count({
      where: { entityId: item.id, action: 'item.created' },
    }),
  ).toBe(1);
});

it('notifies and emails once for a replayed comment', async () => {
  const f = await fixture();
  const path = `/v1/items/${f.item.id}/comments`;
  await create(path, f.session, { body: 'Hello' }, 'k').expect(201);
  await vi.waitFor(() => expect(fake.outbox).toHaveLength(1));
  await create(path, f.session, { body: 'Hello' }, 'k').expect(201);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(fake.outbox.map((m) => m.to)).toEqual([f.member.email]);
  expect(await db.notification.count()).toBe(1);
  expect(
    await db.activityLog.count({ where: { action: 'comment.created' } }),
  ).toBe(1);
});

it('scopes keys per user', async () => {
  const f = await fixture();
  const owner = await cookie(f.member.email);
  const path = `/v1/boards/${f.board.id}/groups`;
  const a = await create(path, f.session, { name: 'G' }, 'shared').expect(201);
  const b = await create(path, owner, { name: 'G' }, 'shared').expect(201);
  expect(b.headers[REPLAYED]).toBeUndefined();
  expect(b.body.id).not.toBe(a.body.id);
  expect(await db.group.count({ where: { name: 'G' } })).toBe(2);
});

it.each([
  ['too long', 'k'.repeat(256)],
  ['a space', 'two words'],
  ['empty', ''],
  ['non-ASCII', 'clé'],
])('rejects a key that is %s', async (_label, key) => {
  const f = await fixture();
  const before = await db.group.count();
  const res = await create(
    `/v1/boards/${f.board.id}/groups`,
    f.session,
    { name: 'G' },
    key,
  ).expect(400);
  expect(res.body.code).toBe('VALIDATION_ERROR');
  expect(await db.group.count()).toBe(before);
});

it('accepts the longest valid key', async () => {
  const f = await fixture();
  const path = `/v1/boards/${f.board.id}/groups`;
  await create(path, f.session, { name: 'G' }, '~'.repeat(255)).expect(201);
});

it('treats a record older than 24 hours as absent', async () => {
  const f = await fixture();
  const path = `/v1/boards/${f.board.id}/groups`;
  const first = await create(path, f.session, { name: 'G' }, 'old').expect(201);
  await db.idempotencyKey.updateMany({
    data: { createdAt: new Date(Date.now() - 25 * 3600 * 1000) },
  });
  const second = await create(path, f.session, { name: 'H' }, 'old').expect(
    201,
  );
  expect(second.headers[REPLAYED]).toBeUndefined();
  expect(second.body.id).not.toBe(first.body.id);
  expect(await db.idempotencyKey.count()).toBe(1);
});

it('creates once when the same key arrives concurrently', async () => {
  const f = await fixture();
  const path = `/v1/boards/${f.board.id}/items`;
  const body = { groupId: f.group.id, name: 'Race' };
  // Hold back key inserts until both requests passed the initial lookup, so
  // they race on the primary key inside their transactions.
  const requests = await db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('LOCK TABLE "IdempotencyKey" IN EXCLUSIVE MODE');
    const pending = Promise.all([
      create(path, f.session, body, 'race').then((r) => r),
      create(path, f.session, body, 'race').then((r) => r),
    ]);
    await vi.waitFor(async () => {
      const [{ waiting }] = await db.$queryRawUnsafe<{ waiting: number }[]>(
        `SELECT count(*)::int AS waiting FROM pg_locks
         WHERE NOT granted AND relation = '"IdempotencyKey"'::regclass`,
      );
      expect(waiting).toBe(2);
    });
    return { pending };
  });
  const [a, b] = await requests.pending;
  expect([a.status, b.status]).toEqual([201, 201]);
  expect(a.body).toEqual(b.body);
  expect([a.headers[REPLAYED], b.headers[REPLAYED]].sort()).toEqual([
    'true',
    undefined,
  ]);
  expect(await db.item.count({ where: { name: 'Race' } })).toBe(1);
  expect(
    await db.activityLog.count({ where: { action: 'item.created' } }),
  ).toBe(1);
});

it('does not store the key when the create fails', async () => {
  const f = await fixture();
  const outsider = await seed('outsider@test.local', 'member');
  const session = await cookie(outsider.email);
  const path = `/v1/boards/${f.board.id}/groups`;
  await create(path, session, { name: 'G' }, 'retry').expect(404);
  await create(path, f.session, { name: '' }, 'retry').expect(400);
  expect(await db.idempotencyKey.count()).toBe(0);
  await db.workspaceMember.create({
    data: { workspaceId: f.workspace.id, userId: outsider.id, role: 'member' },
  });
  await db.boardMember.create({
    data: { boardId: f.board.id, userId: outsider.id, role: 'owner' },
  });
  const res = await create(path, session, { name: 'G' }, 'retry').expect(201);
  expect(res.headers[REPLAYED]).toBeUndefined();
  await create(path, f.session, { name: 'H' }, 'retry').expect(201);
});
