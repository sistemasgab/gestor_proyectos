import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { getPrismaClient } from '@gab/db';
import request from 'supertest';
import { beforeAll, beforeEach, afterAll } from 'vitest';
import { createApp } from '../../src/app.js';
import { createAuth, sessionResolver } from '../../src/auth/config.js';
import { FakeEmailSender, type EmailSender } from '../../src/email/index.js';
import { readEnv } from '../../src/env.js';
import { createLogger } from '../../src/logging.js';
import {
  MemoryFileStorage,
  type FileStorage,
} from '../../src/files/storage.js';

// Refuse a normal application database before deploying or truncating anything.
const url =
  process.env.TEST_DATABASE_URL ??
  'postgresql://gab:gab@127.0.0.1:55433/gab_test';
if (!new URL(url).pathname.endsWith('_test'))
  throw Error('Use a dedicated *_test database');
process.env.DATABASE_URL = url;
export const db = getPrismaClient();
const base = 'http://127.0.0.1:3000';
export const env = readEnv({
  NODE_ENV: 'test',
  BETTER_AUTH_URL: base,
  WEB_URL: 'http://127.0.0.1:5173',
  BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
  LOG_LEVEL: 'info',
  EMAIL_FROM: 'no-reply@test.local',
  RESET_LINK_RATE_LIMIT_MAX: '4',
});
export let logs = '';
export const logger = createLogger(env, {
  write(line: string) {
    logs += line;
  },
});
export const fake = new FakeEmailSender();
export const storage = new MemoryFileStorage('test-bucket');
function setup(
  sender: EmailSender = fake,
  max = 30,
  production = false,
  fileStorage: FileStorage | null = storage,
  // null omits the option so tests can exercise createApp's default.
  notificationEmails: boolean | null = true,
) {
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
    emailSender: sender,
    fileStorage: fileStorage ?? undefined,
    ...(notificationEmails === null ? {} : { notificationEmails }),
    resolveSession: sessionResolver(auth),
  });
  return { auth, http: request(app) };
}
export let ctx: ReturnType<typeof setup>;
export const password = randomBytes(20).toString('hex');
export const adminEmail = 'admin@test.local';
export const email = 'member@test.local';
beforeAll(() => {
  const dbDir = new URL('../../../../packages/db/', import.meta.url);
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
  storage.objects.clear();
  resetApp();
});
afterAll(() => db.$disconnect());
export const post = (
  path: string,
  body: Record<string, unknown>,
  cookie = '',
) =>
  ctx.http
    .post('/api/auth' + path)
    .set('Cookie', cookie)
    .send(body);
export async function seed(email: string, role: 'member' | 'admin') {
  return (
    await ctx.auth.api.createUser({
      body: { email, name: role, password, role },
    })
  ).user;
}
export const login = (address: string, pw = password) =>
  post('/sign-in/email', { email: address, password: pw });
export async function cookie(address: string) {
  const res = await login(address).expect(200);
  return String(res.headers['set-cookie'][0]).split(';')[0]!;
}

export function resetApp(...args: Parameters<typeof setup>) {
  ctx = setup(...args);
}

export async function ownedBoardFixture() {
  const admin = await seed(adminEmail, 'admin');
  const member = await seed(email, 'member');
  const workspace = await db.workspace.create({
    data: {
      name: 'Workspace',
      members: {
        create: [
          { userId: admin.id, role: 'admin' },
          { userId: member.id, role: 'member' },
        ],
      },
    },
  });
  const board = await db.board.create({
    data: {
      name: 'Private',
      workspaceId: workspace.id,
      ownerId: member.id,
      visibility: 'private',
      members: { create: { userId: member.id, role: 'owner' } },
    },
  });
  return { admin, member, workspace, board, session: await cookie(adminEmail) };
}
