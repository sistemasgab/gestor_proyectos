import { expect, it, vi } from 'vitest';
import {
  cookie,
  ctx,
  db,
  env,
  fake,
  logs,
  ownedBoardFixture,
  resetApp,
  seed,
  storage,
} from './support/integration.js';
import type { EmailSender } from '../src/email/index.js';

const inbox = '/v1/notifications';
const prefs = '/v1/me/preferences';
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
      name: '<Task>',
      position: 'a0',
    },
  });
  const column = await db.column.create({
    data: {
      boardId,
      type: 'people',
      title: 'People',
      settings: {},
      position: 'a0',
    },
  });
  const owner = await cookie(base.member.email);
  const path = '/v1/items/' + item.id;
  const set = (userIds: string[]) =>
    ctx.http
      .patch(path + '/columns/' + column.id)
      .set('Cookie', base.session)
      .send({ value: { userIds } });
  const post = () =>
    ctx.http
      .post(path + '/comments')
      .set('Cookie', base.session)
      .send({ body: 'Private comment text' });
  async function join(name: string, visible = true) {
    const user = await seed(name + '@test.local', 'member');
    await db.workspaceMember.create({
      data: { workspaceId: base.workspace.id, userId: user.id, role: 'member' },
    });
    if (visible)
      await db.boardMember.create({
        data: { boardId, userId: user.id, role: 'viewer' },
      });
    return user;
  }
  return { ...base, item, column, owner, set, post, join };
}
it('notifies newly assigned visible people only and emails a safe item link', async () => {
  const f = await fixture(),
    removed = await f.join('removed'),
    added = await f.join('added'),
    hidden = await f.join('hidden', false);
  await f.set([f.member.id, removed.id]).expect(200);
  await f.set([f.member.id, added.id, f.admin.id, hidden.id]).expect(200);
  await f.set([f.member.id, added.id, f.admin.id, hidden.id]).expect(200);
  const rows = await db.notification.findMany({ where: { type: 'assigned' } });
  expect(rows.map((r) => r.recipientId).sort()).toEqual(
    [f.member.id, removed.id, added.id].sort(),
  );
  await vi.waitFor(() => expect(fake.outbox).toHaveLength(3));
  const message = fake.outbox.find((m) => m.to === added.email);
  expect(message).toMatchObject({
    subject: 'Se le asignó una tarea',
    tag: 'notification',
  });
  const link = env.WEB_URL + '/boards/' + f.board.id + '/items/' + f.item.id;
  expect(message?.text).toContain(link);
  expect(message?.html).toContain(link);
  expect(message?.html).not.toContain('<Task>');
});
it('unions creator, active assignees and prior commenters; opt-out suppresses only email', async () => {
  const f = await fixture(),
    assignee = await f.join('assigned'),
    prior = await f.join('prior'),
    hidden = await f.join('hidden', false);
  const getPrefs = () => ctx.http.get(prefs).set('Cookie', f.owner);
  await getPrefs().expect(200, { notificationEmails: true });
  await ctx.http
    .patch(prefs)
    .set('Cookie', f.owner)
    .send({ notificationEmails: false })
    .expect(200, { notificationEmails: false });
  await getPrefs().expect(200, { notificationEmails: false });
  await f.set([assignee.id, f.member.id, hidden.id]).expect(200);
  await db.comment.createMany({
    data: [prior.id, assignee.id, hidden.id].map((authorId) => ({
      authorId,
      itemId: f.item.id,
      body: 'Prior',
    })),
  });
  await vi.waitFor(() =>
    expect(fake.outbox.map((m) => m.to)).toEqual([assignee.email]),
  );
  fake.outbox.length = 0;
  const { body } = await f.post().expect(201);
  const rows = await db.notification.findMany({
    where: { type: 'commented', commentId: body.id },
  });
  expect(rows.map((r) => r.recipientId).sort()).toEqual(
    [prior.id, assignee.id, f.member.id].sort(),
  );
  await vi.waitFor(() => expect(fake.outbox).toHaveLength(2));
  expect(fake.outbox.map((m) => m.to).sort()).toEqual(
    [prior.email, assignee.email].sort(),
  );
  for (const m of fake.outbox) {
    expect(m).toMatchObject({
      subject: 'Nuevo comentario en una tarea',
      tag: 'notification',
    });
    expect(m.text + m.html).not.toContain('Private comment text');
  }
});
it('notifies workspace viewers but ignores assignees in archived columns', async () => {
  const f = await fixture();
  const viewer = await f.join('workspace-viewer', false);
  await db.board.update({
    where: { id: f.board.id },
    data: { visibility: 'workspace' },
  });
  await f.set([viewer.id]).expect(200);
  await f.post().expect(201);
  await db.column.update({
    where: { id: f.column.id },
    data: { archivedAt: new Date() },
  });
  await f.post().expect(201);
  const rows = await db.notification.findMany({
    where: { recipientId: viewer.id },
    orderBy: { createdAt: 'asc' },
  });
  expect(rows.map((row) => row.type)).toEqual(['assigned', 'commented']);
});

it.each([
  ['explicitly off', false],
  ['left at the createApp default', null],
] as const)(
  'keeps in-app notifications but sends no email when %s',
  async (_label, option) => {
    resetApp(fake, 30, false, storage, option);
    const f = await fixture();
    await f.post().expect(201);
    expect(await db.notification.count()).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fake.outbox.filter((m) => m.tag === 'notification')).toEqual([]);
  },
);

it('excludes banned accounts from notifications and email', async () => {
  const f = await fixture();
  const banned = await f.join('banned');
  const active = await f.join('active');
  await db.user.update({ where: { id: banned.id }, data: { banned: true } });
  await f.set([banned.id, active.id]).expect(200);
  const rows = await db.notification.findMany();
  expect(rows.map((row) => row.recipientId)).toEqual([active.id]);
  await vi.waitFor(() =>
    expect(fake.outbox.map((m) => m.to)).toEqual([active.email]),
  );
});

it('does not wait for delivery or lose the in-app notification on failure', async () => {
  const f = await fixture();
  let reject!: (reason: Error) => void;
  resetApp({
    send: () =>
      new Promise((_resolve, r) => {
        reject = r;
      }),
  });
  await f.post().expect(201);
  expect(await db.notification.count()).toBe(1);
  // The send starts after the dispatch-time recipient check.
  await vi.waitFor(() => expect(reject).toBeDefined());
  reject(new Error('private-failure-detail'));
  await vi.waitFor(() =>
    expect(logs).toContain('Notification email delivery failed'),
  );
  expect(logs).not.toContain('private-failure-detail');
});
it('pages newest first, scopes read state to the recipient and hides revoked or archived items', async () => {
  const f = await fixture();
  const get = (suffix = '', query = {}) =>
    ctx.http
      .get(inbox + suffix)
      .set('Cookie', f.owner)
      .query(query);
  await f.post().expect(201);
  await f.post().expect(201);
  // Force a timestamp tie so the cursor must use its ID component.
  await db.notification.updateMany({
    data: { createdAt: new Date('2020-01-01T00:00:00Z') },
  });
  const data = await db.notification.findMany({
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  expect(data).toHaveLength(2);
  const [first, second] = data;
  const head = (await get('', { limit: 1 }).expect(200)).body;
  expect(head.items).toEqual([
    {
      id: first!.id,
      type: 'commented',
      actorId: f.admin.id,
      itemId: f.item.id,
      boardId: f.board.id,
      itemName: f.item.name,
      commentId: first!.commentId,
      readAt: null,
      createdAt: first!.createdAt.toISOString(),
    },
  ]);
  const tail = (await get('', { cursor: head.nextCursor }).expect(200)).body;
  expect(tail.items.map((r: { id: string }) => r.id)).toEqual([second!.id]);
  expect(tail.nextCursor).toBeNull();
  const mark = (actor: string, read: boolean) =>
    ctx.http
      .patch(inbox + '/' + first!.id)
      .set('Cookie', actor)
      .send({ read });
  await mark(f.session, true).expect(404);
  await mark(f.owner, true).expect(200);
  expect(
    (await get('', { unread: 'true' })).body.items.map(
      (r: { id: string }) => r.id,
    ),
  ).toEqual([second!.id]);
  await get('/unread-count').expect(200, { count: 1 });
  await ctx.http
    .post(inbox + '/read-all')
    .set('Cookie', f.owner)
    .expect(204);
  await get('/unread-count').expect(200, { count: 0 });
  await mark(f.owner, false).expect(200);
  await get('/unread-count').expect(200, { count: 1 });
  await db.item.update({
    where: { id: f.item.id },
    data: { archivedAt: new Date() },
  });
  await get().expect(200, { items: [], nextCursor: null });
  await db.item.update({
    where: { id: f.item.id },
    data: { archivedAt: null },
  });
  await db.boardMember.deleteMany({
    where: { boardId: f.board.id, userId: f.member.id },
  });
  await get().expect(200, { items: [], nextCursor: null });
  await get('/unread-count').expect(200, { count: 0 });
});

it('notifies a global admin without memberships when someone else acts', async () => {
  const f = await fixture();
  await db.item.update({
    where: { id: f.item.id },
    data: { createdById: f.admin.id },
  });
  await db.workspaceMember.delete({
    where: {
      workspaceId_userId: { workspaceId: f.workspace.id, userId: f.admin.id },
    },
  });
  await ctx.http
    .post('/v1/items/' + f.item.id + '/comments')
    .set('Cookie', f.owner)
    .send({ body: 'Hello' })
    .expect(201);
  expect(
    await db.notification.count({
      where: { recipientId: f.admin.id, type: 'commented' },
    }),
  ).toBe(1);
});

// Holds every send until released, so later emails wait in the queue.
function gatedSender() {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const entered: string[] = [];
  const sender: EmailSender = {
    async send(message) {
      entered.push(message.to);
      await gate;
      return fake.send(message);
    },
  };
  return { sender, release, entered };
}

it.each([
  {
    change: 'board access is revoked',
    apply: (boardId: string, userId: string) =>
      db.boardMember.delete({ where: { boardId_userId: { boardId, userId } } }),
  },
  {
    change: 'the account is banned',
    apply: (_: string, userId: string) =>
      db.user.update({ where: { id: userId }, data: { banned: true } }),
  },
  {
    change: 'email notifications are turned off',
    apply: (_: string, userId: string) =>
      db.userPreference.upsert({
        where: { userId },
        create: { userId, notificationEmails: false },
        update: { notificationEmails: false },
      }),
  },
])(
  'drops a queued email when $change before it goes out',
  async ({ apply }) => {
    const f = await fixture();
    const first = await f.join('first');
    const lost = await f.join('lost');
    const kept = await f.join('kept');
    const { sender, release, entered } = gatedSender();
    resetApp(sender);
    // The first email holds the transport; the next ones wait behind it.
    await f.set([first.id]).expect(200);
    await vi.waitFor(() => expect(entered).toEqual([first.email]));
    await f.set([first.id, lost.id, kept.id]).expect(200);
    expect(await db.notification.count()).toBe(3);
    await apply(f.board.id, lost.id);
    release();
    await vi.waitFor(() =>
      expect(fake.outbox.map((m) => m.to).sort()).toEqual(
        [first.email, kept.email].sort(),
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fake.outbox.map((m) => m.to)).not.toContain(lost.email);
    expect(logs).not.toContain(lost.email);
  },
);
