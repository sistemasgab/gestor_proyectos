import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { getPrismaClient } from '@gab/db';
import { afterAll, beforeAll, expect, it } from 'vitest';

const url =
  process.env.TEST_DATABASE_URL ??
  'postgresql://gab:gab@127.0.0.1:55433/gab_test';
if (!new URL(url).pathname.endsWith('_test'))
  throw Error('Use a dedicated *_test database');
process.env.DATABASE_URL = url;
const db = getPrismaClient();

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
afterAll(() => db.$disconnect());

function userData() {
  const id = randomUUID();
  return { id, name: 'Author', email: id + '@test.local' };
}

it('rejects a second value for the same item and column', async () => {
  await expect(
    db.$transaction(async (tx) => {
      const user = await tx.user.create({ data: userData() });
      const workspace = await tx.workspace.create({
        data: { name: 'Company' },
      });
      const board = await tx.board.create({
        data: { name: 'Board', workspaceId: workspace.id, ownerId: user.id },
      });
      const group = await tx.group.create({
        data: { boardId: board.id, name: 'Group', position: 'a0' },
      });
      const item = await tx.item.create({
        data: {
          boardId: board.id,
          groupId: group.id,
          createdById: user.id,
          name: 'Item',
          position: 'a0',
        },
      });
      const column = await tx.column.create({
        data: {
          boardId: board.id,
          title: 'Note',
          type: 'text',
          position: 'a0',
        },
      });
      const data = { itemId: item.id, columnId: column.id, value: 'First' };
      await tx.columnValue.create({ data });
      await tx.columnValue.create({ data: { ...data, value: 'Second' } });
    }),
  ).rejects.toMatchObject({
    code: 'P2002',
    meta: { modelName: 'ColumnValue' },
  });
});

it('rejects an unattached file even while its upload is pending', async () => {
  await expect(
    db.$transaction(async (tx) => {
      const user = await tx.user.create({ data: userData() });
      await tx.file.create({
        data: {
          uploaderId: user.id,
          name: 'note.txt',
          mimeType: 'text/plain',
          size: 1,
          bucket: 'test',
          key: randomUUID(),
        },
      });
    }),
  ).rejects.toThrow(/File_attachment_parent_check/);
});
