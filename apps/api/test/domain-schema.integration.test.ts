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

type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];

async function fixture(tx: Tx) {
  const user = await tx.user.create({ data: userData() });
  const workspace = await tx.workspace.create({ data: { name: 'Company' } });
  const boardData = { workspaceId: workspace.id, ownerId: user.id };
  const board = await tx.board.create({
    data: { ...boardData, name: 'Board' },
  });
  const other = await tx.board.create({
    data: { ...boardData, name: 'Other' },
  });
  const group = await tx.group.create({
    data: { boardId: board.id, name: 'Group', position: 'a0' },
  });
  const itemData = {
    boardId: board.id,
    groupId: group.id,
    createdById: user.id,
    name: 'Item',
    position: 'a0',
  };
  const item = await tx.item.create({ data: itemData });
  const createColumn = (boardId: string, type: 'text' | 'files') =>
    tx.column.create({ data: { boardId, title: type, type, position: 'a0' } });
  const valueData = async (boardId: string) => ({
    boardId: board.id,
    itemId: item.id,
    columnId: (await createColumn(boardId, 'text')).id,
    value: 'First',
  });
  const fileData = async (boardId: string) => ({
    boardId: board.id,
    itemId: item.id,
    columnId: (await createColumn(boardId, 'files')).id,
    uploaderId: user.id,
    name: 'note.txt',
    mimeType: 'text/plain',
    size: 1,
    bucket: 'test',
    key: randomUUID(),
  });
  const otherComment = async () => {
    const otherGroup = await tx.group.create({
      data: { boardId: other.id, name: 'Group', position: 'a0' },
    });
    const otherItem = await tx.item.create({
      data: { ...itemData, boardId: other.id, groupId: otherGroup.id },
    });
    return tx.comment.create({
      data: { itemId: otherItem.id, authorId: user.id, body: 'Comment' },
    });
  };
  return { board, other, itemData, valueData, fileData, otherComment };
}

// A successful callback rolls back too, so neither passing nor failing cases leave fixtures.
const rollback = new Error('rollback fixture');
async function withBoards(
  run: (tx: Tx, f: Awaited<ReturnType<typeof fixture>>) => Promise<void>,
) {
  try {
    await db.$transaction(async (tx) => {
      await run(tx, await fixture(tx));
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
}

it('rejects an item whose group belongs to another board', async () => {
  await expect(
    withBoards(async (tx, f) => {
      await tx.item.create({ data: { ...f.itemData, boardId: f.other.id } });
    }),
  ).rejects.toMatchObject({ code: 'P2003', meta: { modelName: 'Item' } });
});

it('rejects a column value whose column belongs to another board', async () => {
  await expect(
    withBoards(async (tx, f) => {
      await tx.columnValue.create({ data: await f.valueData(f.other.id) });
    }),
  ).rejects.toMatchObject({
    code: 'P2003',
    meta: { modelName: 'ColumnValue' },
  });
});

it('rejects a file whose column belongs to another board', async () => {
  await expect(
    withBoards(async (tx, f) => {
      await tx.file.create({ data: await f.fileData(f.other.id) });
    }),
  ).rejects.toMatchObject({ code: 'P2003', meta: { modelName: 'File' } });
});

it('rejects a file that omits its board to bypass the composite keys', async () => {
  await expect(
    withBoards(async (tx, f) => {
      await tx.file.create({
        data: { ...(await f.fileData(f.other.id)), boardId: null },
      });
    }),
  ).rejects.toThrow(/File_attachment_board_check/);
});

it('rejects a file attached to an item and to a comment on another board', async () => {
  await expect(
    withBoards(async (tx, f) => {
      const data = await f.fileData(f.board.id);
      const commentId = (await f.otherComment()).id;
      await tx.file.create({
        data: { ...data, columnId: undefined, commentId },
      });
    }),
  ).rejects.toThrow(/File_attachment_parent_check/);
});

it('rejects a column file attached to a comment instead of an item', async () => {
  await expect(
    withBoards(async (tx, f) => {
      const data = await f.fileData(f.board.id);
      const commentId = (await f.otherComment()).id;
      await tx.file.create({
        data: { ...data, itemId: undefined, commentId },
      });
    }),
  ).rejects.toThrow(/File_attachment_(parent|board)_check/);
});

it('accepts a comment-only attachment without a board', async () => {
  await withBoards(async (tx, f) => {
    const data = await f.fileData(f.board.id);
    const commentId = (await f.otherComment()).id;
    await tx.file.create({
      data: {
        ...data,
        boardId: null,
        itemId: undefined,
        columnId: undefined,
        commentId,
      },
    });
  });
});

it('accepts an item, column value and file on the same board', async () => {
  await withBoards(async (tx, f) => {
    await tx.columnValue.create({ data: await f.valueData(f.board.id) });
    await tx.file.create({ data: await f.fileData(f.board.id) });
  });
});

it('rejects a second value for the same item and column', async () => {
  await expect(
    withBoards(async (tx, f) => {
      const data = await f.valueData(f.board.id);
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
