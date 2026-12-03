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
  LOG_LEVEL: 'silent',
});
const logger = createLogger(env);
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
    'TRUNCATE TABLE "session","account","verification","rateLimit","user"',
  );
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
            m.Subject === 'Reset your password' &&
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
      throw new Error('private transport diagnostics');
    },
  });
  await seed(email, 'member');
  const known = await reset(email).expect(200);
  const unknown = await reset('absent@test.local').expect(200);
  expect(known.body).toEqual(unknown.body);
});
