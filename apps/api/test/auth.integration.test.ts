import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { getPrismaClient } from '@gab/db';
import request from 'supertest';
import { beforeAll, beforeEach, afterAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createAuth, sessionResolver } from '../src/auth/config.js';
import {
  FakeEmailSender,
  createEmailSender,
  type EmailSender,
} from '../src/email/index.js';
import { readEnv } from '../src/env.js';
import { createLogger } from '../src/logging.js';

// Refuse a normal application database before deploying or truncating anything.
const url =
  process.env.TEST_DATABASE_URL ??
  'postgresql://gab:gab@127.0.0.1:55433/gab_test';
if (!new URL(url).pathname.endsWith('_test'))
  throw Error('Use a dedicated *_test database');
process.env.DATABASE_URL = url;
const db = getPrismaClient();
const base = 'http://127.0.0.1:3000';
const env = readEnv({
  NODE_ENV: 'test',
  BETTER_AUTH_URL: base,
  WEB_URL: 'http://127.0.0.1:5173',
  BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
  LOG_LEVEL: 'info',
  EMAIL_FROM: 'no-reply@test.local',
  RESET_LINK_RATE_LIMIT_MAX: '4',
});
let logs = '';
const logger = createLogger(env, {
  write(line: string) {
    logs += line;
  },
});
const fake = new FakeEmailSender();
function setup(sender: EmailSender = fake, max = 30, production = false) {
  const auth = createAuth(
    {
      ...env,
      NODE_ENV: production ? 'production' : 'test',
      AUTH_RATE_LIMIT_MAX: max,
    },
    db,
    sender,
    logger,
  );
  const app = createApp({
    env,
    logger,
    auth,
    resolveSession: sessionResolver(auth),
  });
  return { auth, http: request(app) };
}
let ctx: ReturnType<typeof setup>;
const password = randomBytes(20).toString('hex');
const adminEmail = 'admin@test.local';
const email = 'member@test.local';
beforeAll(() => {
  const dbDir = new URL('../../../packages/db/', import.meta.url);
  const prisma = createRequire(new URL('package.json', dbDir)).resolve(
    'prisma/build/index.js',
  );
  execFileSync(process.execPath, [prisma, 'migrate', 'deploy'], {
    cwd: dbDir,
    env: { ...process.env, DIRECT_URL: url },
    stdio: 'pipe',
  });
}, 60000);
beforeEach(async () => {
  await db.$executeRawUnsafe(
    'TRUNCATE TABLE "Workspace","activityLog","session","account","verification","rateLimit","user" CASCADE',
  );
  logs = '';
  fake.outbox.length = 0;
  ctx = setup();
});
afterAll(() => db.$disconnect());
const post = (path: string, body: Record<string, unknown>, cookie = '') =>
  ctx.http
    .post('/api/auth' + path)
    .set('Cookie', cookie)
    .send(body);
async function seed(email: string, role: 'member' | 'admin') {
  return (
    await ctx.auth.api.createUser({
      body: { email, name: role, password, role },
    })
  ).user;
}
const login = (address: string, pw = password) =>
  post('/sign-in/email', { email: address, password: pw });
async function cookie(address: string) {
  const res = await login(address).expect(200);
  return String(res.headers['set-cookie'][0]).split(';')[0]!;
}
const me = (c: string) => ctx.http.get('/v1/me').set('Cookie', c);
const reset = (address: string) =>
  post('/request-password-reset', { email: address });
function token() {
  const link = new URL(fake.outbox.at(-1)!.text.match(/https?:\/\/\S+/)![0]);
  expect(link.origin + link.pathname).toBe(env.WEB_URL + '/reset-password');
  return link.searchParams.get('token')!;
}
it('denies public registration', async () => {
  expect(
    (await post('/sign-up/email', { email, name: 'Visitor', password })).status,
  ).toBeGreaterThanOrEqual(400);
  expect(await db.user.count()).toBe(0);
});
it('provisions a member without disclosing or accepting a password; forbids member provisioning', async () => {
  await seed(adminEmail, 'admin');
  const c = await cookie(adminEmail);
  expect((await me(c).expect(200)).body.user.role).toBe('admin');
  await post(
    '/admin/set-role',
    { userId: (await me(c)).body.user.id, role: ['admin', 'member'] },
    c,
  ).expect(400);
  const details = { name: 'Member', email };
  await post('/admin/create-user', { ...details, password }, c).expect(400);
  const created = await post('/admin/create-user', details, c).expect(200);
  expect(created.body.user.role).toBe('member');
  expect(created.text).not.toMatch(/password/i);
  const known = await reset(email).expect(200);
  expect((await reset('unknown@test.local').expect(200)).body).toEqual(
    known.body,
  );
  expect(fake.outbox).toHaveLength(1);
  const body = { token: token(), newPassword: password };
  await post('/reset-password', body).expect(200);
  expect((await post('/reset-password', body)).status).toBeGreaterThanOrEqual(
    400,
  );
  const member = await cookie(email);
  expect((await me(member).expect(200)).body.user.role).toBe('member');
  await post(
    '/admin/create-user',
    { ...details, email: 'another@test.local' },
    member,
  ).expect(403);
});
it('revokes every session on password reset', async () => {
  await seed(email, 'member');
  const sessions = [await cookie(email), await cookie(email)];
  await reset(email).expect(200);
  await post('/reset-password', {
    token: token(),
    newPassword: randomBytes(20).toString('hex'),
  }).expect(200);
  for (const c of sessions) await me(c).expect(401);
});
it('ban revokes existing sessions; unban allows sign-in again', async () => {
  await seed(adminEmail, 'admin');
  const { id: userId } = await seed(email, 'member');
  const admin = await cookie(adminEmail),
    member = await cookie(email);
  await post('/admin/ban-user', { userId }, admin).expect(200);
  await me(member).expect(401);
  await login(email).expect(403);
  await post('/admin/unban-user', { userId }, admin).expect(200);
  await login(email).expect(200);
});
const send = () =>
  post('/email-otp/send-verification-otp', {
    email,
    type: 'email-verification',
  }).expect(200);
const otp = () => fake.outbox.at(-1)!.text.match(/\b\d{6}\b/)![0];
const verify = (otp: string) => post('/email-otp/verify-email', { email, otp });
it.each(['correct', 'expired', 'exhausted'])(
  'checks %s verification codes',
  async (mode) => {
    await seed(email, 'member');
    await send();
    const code = otp();
    if (mode === 'expired')
      await db.verification.updateMany({ data: { expiresAt: new Date(0) } });
    if (mode === 'exhausted')
      for (let i = 0; i < 5; i++)
        expect(
          (await verify(code === '000000' ? '111111' : '000000')).status,
        ).toBeGreaterThanOrEqual(400);
    const result = await verify(code);
    expect(result.status === 200).toBe(mode === 'correct');
    expect(
      (await db.user.findUniqueOrThrow({ where: { email } })).emailVerified,
    ).toBe(mode === 'correct');
  },
);
it('changes only the verified new address, preserving id and role', async () => {
  const { id } = await seed(email, 'member');
  const c = await cookie(email),
    newEmail = 'new@test.local';
  await post('/email-otp/request-email-change', { newEmail }, c).expect(200);
  expect(fake.outbox.at(-1)).toMatchObject({
    to: newEmail,
    tag: 'change-email-otp',
  });
  expect((await db.user.findUniqueOrThrow({ where: { id } })).email).toBe(
    email,
  );
  await post('/email-otp/change-email', { newEmail, otp: otp() }, c).expect(
    200,
  );
  expect(await db.user.findUniqueOrThrow({ where: { id } })).toMatchObject({
    email: newEmail,
    role: 'member',
  });
});
it('persists rate limits across auth instances', async () => {
  ctx = setup(fake, 2);
  await login(email).expect(401);
  await login(email).expect(401);
  ctx = setup(fake, 2);
  await login(email).expect(429);
  expect(await db.rateLimit.count()).toBeGreaterThan(0);
});
it('sets HttpOnly and Secure on production cookies', async () => {
  ctx = setup(fake, 30, true);
  await seed(email, 'member');
  const result = await login(email).expect(200);
  expect(result.headers['set-cookie'][0]).toMatch(/HttpOnly/i);
  expect(result.headers['set-cookie'][0]).toMatch(/; Secure/i);
});
it('delivers a reset message via SMTP to Mailpit', async (t) => {
  const endpoint = 'http://127.0.0.1:8025/api/v1/messages';
  try {
    if (!(await fetch(endpoint, { signal: AbortSignal.timeout(1500) })).ok)
      throw Error();
  } catch {
    if (process.env.CI) throw Error('Mailpit REST API is required in CI');
    t.skip('Mailpit REST API is unreachable');
    return;
  }
  ctx = setup(
    createEmailSender(
      {
        ...env,
        EMAIL_TRANSPORT: 'smtp',
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: 1025,
      },
      logger,
    ),
  );
  const address = randomUUID() + '@test.local';
  await seed(address, 'member');
  await reset(address).expect(200);
  await expect
    .poll(
      async () => {
        const data = (await (await fetch(endpoint)).json()) as {
          messages: { To: { Address: string }[]; Subject: string }[];
        };
        return data.messages.some(
          (m) =>
            m.Subject === 'Restablezca su contraseña' &&
            m.To.some((r) => r.Address === address),
        );
      },
      { timeout: 5000 },
    )
    .toBe(true);
});

it('does not reveal delivery failures in the reset response', async () => {
  ctx = setup({
    async send() {
      throw Object.assign(new Error('private transport diagnostics'), {
        code: 'ECONNRESET',
      });
    },
  });
  await seed(email, 'member');
  const known = await reset(email).expect(200);
  const unknown = await reset('absent@test.local').expect(200);
  expect(known.body).toEqual(unknown.body);
  expect(logs).toContain('ECONNRESET');
  expect(
    logs.includes('private transport diagnostics') || logs.includes(email),
  ).toBe(false);
});

const issue = (id: string, session = '') =>
  ctx.http.post('/v1/admin/users/' + id + '/reset-link').set('Cookie', session);
const redeem = (token: string) =>
  post('/reset-password', { token, newPassword: password });
async function principals() {
  const actor = await seed(adminEmail, 'admin');
  const target = await seed(email, 'member');
  return { actor, id: target.id, admin: await cookie(adminEmail) };
}
it('restricts reset-link issuance and rejects invalid targets', async () => {
  const { id, admin } = await principals();
  await issue(id).expect(401);
  await issue(id, admin).set('Origin', 'https://untrusted.test').expect(403);
  await issue(id, await cookie(email)).expect(403);
  await issue('bad!', admin).expect(400);
  expect((await issue(randomUUID(), admin).expect(404)).body.code).toBe(
    'NOT_FOUND',
  );
  await post('/admin/ban-user', { userId: id }, admin).expect(200);
  expect((await issue(id, admin).expect(409)).body.code).toBe('CONFLICT');
});
it('requires a fresh admin session before issuing or auditing a reset link', async () => {
  const { id, actor, admin } = await principals();
  await db.session.updateMany({
    where: { userId: actor.id },
    data: { createdAt: new Date(Date.now() - 601_000) },
  });
  const rejected = await issue(id, admin).expect(403);
  expect(rejected.body.code).toBe('SESSION_NOT_FRESH');
  expect(await db.verification.count({ where: { value: id } })).toBe(0);
  expect(await db.activityLog.count()).toBe(0);
  await issue(id, await cookie(adminEmail)).expect(200);
});
it.each([
  ['expired', -60_000, 200],
  ['active', 60_000, 409],
  ['permanent', null, 409],
] as const)('handles a %s ban during issuance', async (_, offset, status) => {
  const { id, admin } = await principals();
  await db.user.update({
    where: { id },
    data: {
      banned: true,
      banExpires: offset === null ? null : new Date(Date.now() + offset),
    },
  });
  await issue(id, admin).expect(status);
});
it('rotates both channels, audits issuance and redeems exactly once via native reset', async () => {
  const { id, actor, admin } = await principals();
  const member = await cookie(email);
  await reset(email).expect(200);
  const mailed = token();
  const first = await issue(id, admin).expect(200);
  const tokenFrom = (url: string) => new URL(url).searchParams.get('token')!;
  await redeem(mailed).expect(400);
  const start = Date.now();
  const second = await issue(id, admin)
    .expect('Cache-Control', 'no-store')
    .expect(200);
  const latest = tokenFrom(second.body.url);
  expect(
    new URL(second.body.url).origin + new URL(second.body.url).pathname ===
      env.WEB_URL + '/reset-password',
  ).toBe(true);
  const lifetime = Date.parse(second.body.expiresAt) - start;
  expect(lifetime).toBeGreaterThanOrEqual(20 * 60000);
  expect(lifetime).toBeLessThanOrEqual(20 * 60000 + Date.now() - start);
  expect(/^[a-zA-Z0-9]{24}$/.test(latest)).toBe(true);
  await redeem(tokenFrom(first.body.url)).expect(400);
  const rows = await db.activityLog.findMany();
  expect(rows).toHaveLength(2);
  for (const row of rows) {
    expect(
      row.actorId === actor.id &&
        row.action === 'user.reset_link_created' &&
        row.entityType === 'user' &&
        row.entityId === id &&
        row.createdAt instanceof Date,
    ).toBe(true);
  }
  const results = await Promise.all([redeem(latest), redeem(latest)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  await redeem(latest).expect(400);
  await me(member).expect(401);
  for (const secret of [
    mailed,
    latest,
    tokenFrom(first.body.url),
    second.body.url,
  ]) {
    expect((JSON.stringify(rows) + logs).includes(secret)).toBe(false);
  }
});
it('does not redeem an expired admin link', async () => {
  const { id, admin } = await principals();
  const link = await issue(id, admin).expect(200);
  await db.verification.updateMany({
    where: { value: id },
    data: { expiresAt: new Date(0) },
  });
  await redeem(new URL(link.body.url).searchParams.get('token')!).expect(400);
});
it('serializes issuers and shares the database quota across instances', async () => {
  const { id, admin } = await principals();
  const results = await Promise.all(
    Array.from({ length: 5 }, () => issue(id, admin)),
  );
  expect(results.map((r) => r.status).sort()).toEqual([
    200, 200, 200, 200, 429,
  ]);
  expect(await db.verification.count({ where: { value: id } })).toBe(1);
  ctx = setup();
  await issue(id, admin).expect(429);
  await db.rateLimit.updateMany({
    where: { key: { startsWith: 'admin-reset-link:' } },
    data: { lastRequest: BigInt(Date.now() - 15 * 60_000) },
  });
  await issue(id, admin).expect(200);
});
it('requires a recent sign-in for both email-change steps', async () => {
  await seed(email, 'member');
  const stale = await cookie(email),
    newEmail = 'new@test.local';
  await post('/email-otp/request-email-change', { newEmail }, stale).expect(
    200,
  );
  const code = otp();
  await db.session.updateMany({
    data: { createdAt: new Date(Date.now() - 601000) },
  });
  for (const path of [
    '/email-otp/request-email-change',
    '/email-otp/change-email',
  ]) {
    const rejected = await post(path, { newEmail, otp: code }, stale).expect(
      403,
    );
    expect(rejected.body.code).toBe('SESSION_NOT_FRESH');
  }
  await post(
    '/email-otp/change-email',
    { newEmail, otp: code },
    await cookie(email),
  ).expect(200);
});
it.each([
  '/admin/remove-user',
  '/admin/update-user',
  '/admin/set-user-password',
  '/admin/impersonate-user',
  '/sign-in/email-otp',
  '/email-otp/request-password-reset',
  '/forget-password/email-otp',
  '/email-otp/reset-password',
])('disables %s', async (path) => {
  await post(path, {}).expect(404);
});
it.each(['sign-in', 'forget-password'])(
  'refuses %s OTP delivery',
  async (type) => {
    await post('/email-otp/send-verification-otp', { email, type }).expect(400);
    expect(fake.outbox).toHaveLength(0);
  },
);
it('does not trust caller-supplied addresses for auth rate limiting', async () => {
  ctx = setup(fake, 1);
  await login(email).expect(401);
  await login(email)
    .set('x-forwarded-for', '192.0.2.1')
    .set('x-gab-client-ip', '192.0.2.2')
    .expect(429);
});
function seedCLI(mode: string, pw = password) {
  return execFileSync(
    process.execPath,
    ['--import', 'tsx', 'src/auth/seed-admin.ts'],
    {
      env: {
        ...process.env,
        NODE_ENV: mode,
        ADMIN_EMAIL: adminEmail,
        ADMIN_PASSWORD: pw,
        ADMIN_NAME: 'Seed admin',
      },
      stdio: 'pipe',
    },
  );
}
it('refuses production and pre-existing unsafe seed identities', async () => {
  expect(() => seedCLI('production')).toThrow(/local-only/);
  const { id } = await seed(adminEmail, 'member');
  await db.user.update({ where: { id }, data: { emailVerified: true } });
  expect(() => seedCLI('test')).toThrow(/existing identity/);
  await db.user.update({
    where: { id },
    data: { role: 'admin', emailVerified: false },
  });
  expect(() => seedCLI('test')).toThrow(/existing identity/);
});
it('preserves the seeded password on rerun and authenticates the seeded admin', async () => {
  seedCLI('test');
  seedCLI('test', randomUUID());
  expect((await me(await cookie(adminEmail)).expect(200)).body.user.role).toBe(
    'admin',
  );
});

it('waits for detached auth email delivery when draining', async () => {
  let complete!: () => void;
  const blocked = new Promise<void>((resolve) => {
    complete = resolve;
  });
  ctx = setup({
    async send() {
      await blocked;
      return { id: randomUUID() };
    },
  });
  await seed(email, 'member');
  await reset(email).expect(200);
  let drained = false;
  const drain = ctx.auth.drainEmail().then(() => {
    drained = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  expect(drained).toBe(false);
  complete();
  await drain;
  expect(drained).toBe(true);
});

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
