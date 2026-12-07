import { randomUUID } from 'node:crypto';
import { getPrismaClient } from '@gab/db';
import {
  createCommentFileSchema,
  createFileSchema,
  domainIdSchema,
  fileDownloadSchema,
  filePageSchema,
  fileSchema,
  fileUploadSchema,
  type BoardAction,
} from '@gab/shared';
import { Router } from 'express';
import type { Logger } from 'pino';
import { z } from 'zod';
import {
  assertWritable,
  boardAccess,
  conflict,
  forbidden,
  missing,
  mutate,
  type AccessDb,
} from '../access/index.js';
import { page, pageQuery } from '../access/page.js';
import { send } from '../access/response.js';
import type { SessionUser } from '../auth.js';
import { AppError } from '../errors.js';
import { logActivity } from '../items/activity.js';
import type { FileStorage } from './storage.js';

export type DiscardObjects = (keys: string[]) => Promise<void>;

// Each item and each comment holds at most this many files, pending or ready.
export const MAX_FILES_PER_PARENT = 20;
// A comment deletion may discard dozens of objects: bound concurrent removals.
const REMOVAL_CONCURRENCY = 5;

// Rows go first, inside the transaction; objects are removed after commit. A failed
// removal leaves an orphaned object (PLAN pending decision #8), logged by key only.
export function discardObjects(
  storage: FileStorage | undefined,
  logger: Logger,
): DiscardObjects {
  return async (keys) => {
    for (let start = 0; start < keys.length; start += REMOVAL_CONCURRENCY)
      await Promise.all(
        keys.slice(start, start + REMOVAL_CONCURRENCY).map(async (key) => {
          try {
            if (!storage) throw new Error('File storage is not configured');
            await storage.remove(key);
          } catch (err) {
            logger.warn({ err, key }, 'File object removal failed');
          }
        }),
      );
  };
}

// A failed confirmation transaction may still have committed (e.g. a lost COMMIT
// acknowledgement). Remove the copy only when the row provably does not reference it;
// if the row cannot be re-read, keep the object rather than risk a dangling ready row.
async function discardUnlessCommitted(
  id: string,
  key: string,
  discard: DiscardObjects,
  logger: Logger,
) {
  let row;
  try {
    row = await getPrismaClient().file.findUnique({
      where: { id },
      select: { key: true },
    });
  } catch (err) {
    logger.warn(
      { err, fileId: id, key },
      'File confirmation outcome unknown; keeping copied object',
    );
    return;
  }
  if (row?.key !== key) await discard([key]);
}

async function assertBelowFileLimit(
  db: AccessDb,
  parent: { itemId: string } | { commentId: string },
) {
  if ((await db.file.count({ where: parent })) >= MAX_FILES_PER_PARENT)
    throw conflict('File limit reached');
}

function requireStorage(storage: FileStorage | undefined) {
  if (!storage)
    throw new AppError(
      'SERVICE_UNAVAILABLE',
      503,
      'File storage is not configured',
    );
  return storage;
}

function read<T>(operation: (db: AccessDb) => Promise<T>) {
  return getPrismaClient().$transaction(operation, {
    isolationLevel: 'RepeatableRead',
  });
}

// A file belongs to exactly one parent: an item or a comment on an item.
async function fileContext(
  db: AccessDb,
  actor: SessionUser,
  id: string,
  action: BoardAction = 'board.view',
) {
  const file = await db.file.findUnique({
    where: { id },
    include: {
      item: true,
      column: { select: { archivedAt: true } },
      comment: { include: { item: true } },
    },
  });
  const item = file?.item ?? file?.comment?.item;
  if (!file || !item) throw missing();
  const { capabilities } = await boardAccess(db, actor, item.boardId, action);
  // Archived items and files columns keep their files readable but read-only.
  if (action !== 'board.view') {
    assertWritable(item.archivedAt);
    assertWritable(file.column?.archivedAt ?? null);
  }
  return { file, item, capabilities };
}

// Uploads land on a staging key that only the presigned PUT can reach; confirmation
// copies them to a final key, so a still-valid upload URL never touches confirmed bytes.
// Each confirmation attempt copies to its own final key: a concurrent attempt that
// loses the race never overwrites the bytes another attempt already confirmed.
const stagingKey = (id: string) => `uploads/${id}`;
const finalKey = (file: {
  id: string;
  itemId: string | null;
  commentId: string | null;
}) =>
  (file.itemId
    ? `items/${file.itemId}/${file.id}`
    : `comments/${file.commentId}/${file.id}`) + `/${randomUUID()}`;

async function filesColumn(db: AccessDb, boardId: string, id: string) {
  const column = await db.column.findUnique({
    where: { id_boardId: { id, boardId } },
  });
  if (!column) throw missing();
  if (column.type !== 'files')
    throw new AppError('VALIDATION_ERROR', 400, 'Column does not accept files');
  assertWritable(column.archivedAt);
}

const cursorKey = z.templateLiteral([
  z.iso.datetime({ precision: 3 }),
  '|',
  domainIdSchema,
]);
async function readyFiles(
  db: AccessDb,
  parent: { itemId: string } | { commentId: string },
  actor: SessionUser,
  query: unknown,
) {
  const scope = JSON.stringify(['files', parent, actor.id]);
  const { after, limit } = pageQuery(query, scope, cursorKey);
  const [time, id] = after?.split('|') ?? [];
  const rows = await db.file.findMany({
    where: {
      ...parent,
      status: 'ready',
      ...(time && id
        ? {
            OR: [
              { createdAt: { gt: new Date(time) } },
              { createdAt: new Date(time), id: { gt: id } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: limit + 1,
  });
  return page(
    rows,
    limit,
    scope,
    (row) => row.createdAt.toISOString() + '|' + row.id,
  );
}

const contentType = (value: string | undefined) =>
  value?.split(';')[0]?.trim().toLowerCase();

export function fileRoutes(
  storage: FileStorage | undefined,
  discard: DiscardObjects,
) {
  const itemFiles = Router();
  const commentFiles = Router();
  const files = Router();

  async function signUpload<
    T extends { key: string; mimeType: string; size: number },
  >(file: T) {
    const upload = await requireStorage(storage).presignUpload({
      key: file.key,
      contentType: file.mimeType,
      size: file.size,
    });
    return { file, upload };
  }

  itemFiles.post('/:itemId/files', async (req, res) => {
    const { bucket } = requireStorage(storage);
    const itemId = domainIdSchema.parse(req.params.itemId),
      actor = res.locals.user,
      id = randomUUID();
    const row = await mutate(async (db) => {
      const item = await db.item.findUnique({ where: { id: itemId } });
      if (!item) throw missing();
      await boardAccess(db, actor, item.boardId, 'file.write');
      assertWritable(item.archivedAt);
      const { columnId, ...data } = createFileSchema.parse(req.body);
      if (columnId) await filesColumn(db, item.boardId, columnId);
      await assertBelowFileLimit(db, { itemId: item.id });
      // Keys carry only ids: file names are content and never reach storage paths.
      return db.file.create({
        data: {
          ...data,
          id,
          itemId: item.id,
          boardId: item.boardId,
          columnId,
          uploaderId: actor.id,
          bucket,
          key: stagingKey(id),
        },
      });
    });
    send(res.status(201), fileUploadSchema, await signUpload(row));
  });
  itemFiles.get('/:itemId/files', async (req, res) => {
    const itemId = domainIdSchema.parse(req.params.itemId);
    const result = await read(async (db) => {
      const item = await db.item.findUnique({ where: { id: itemId } });
      if (!item) throw missing();
      await boardAccess(db, res.locals.user, item.boardId);
      return readyFiles(db, { itemId }, res.locals.user, req.query);
    });
    send(res, filePageSchema, result);
  });

  // Comment attachments: the comment author, who must also hold file.write.
  commentFiles.post('/:commentId/files', async (req, res) => {
    const { bucket } = requireStorage(storage);
    const commentId = domainIdSchema.parse(req.params.commentId),
      actor = res.locals.user,
      id = randomUUID();
    const row = await mutate(async (db) => {
      const comment = await db.comment.findUnique({
        where: { id: commentId },
        include: { item: true },
      });
      if (!comment) throw missing();
      await boardAccess(db, actor, comment.item.boardId, 'file.write');
      if (comment.authorId !== actor.id) throw forbidden();
      assertWritable(comment.item.archivedAt);
      const data = createCommentFileSchema.parse(req.body);
      await assertBelowFileLimit(db, { commentId });
      return db.file.create({
        data: {
          ...data,
          id,
          commentId,
          uploaderId: actor.id,
          bucket,
          key: stagingKey(id),
        },
      });
    });
    send(res.status(201), fileUploadSchema, await signUpload(row));
  });
  commentFiles.get('/:commentId/files', async (req, res) => {
    const commentId = domainIdSchema.parse(req.params.commentId);
    const result = await read(async (db) => {
      const comment = await db.comment.findUnique({
        where: { id: commentId },
        include: { item: true },
      });
      if (!comment) throw missing();
      await boardAccess(db, res.locals.user, comment.item.boardId);
      return readyFiles(db, { commentId }, res.locals.user, req.query);
    });
    send(res, filePageSchema, result);
  });

  // The uploader confirms once storage holds exactly the declared object.
  files.post('/:fileId/confirm', async (req, res) => {
    const store = requireStorage(storage);
    const id = domainIdSchema.parse(req.params.fileId),
      actor = res.locals.user;
    const pending = async (db: AccessDb) => {
      const context = await fileContext(db, actor, id, 'file.write');
      if (context.file.uploaderId !== actor.id) throw forbidden();
      if (context.file.status !== 'pending')
        throw conflict('File is already confirmed');
      return context;
    };
    // Check storage outside any transaction: a slow HEAD must not hold row locks.
    const { file } = await read(pending);
    const stored = await store.head(file.key);
    if (!stored) throw conflict('Upload not found');
    if (
      stored.size !== file.size ||
      contentType(stored.contentType) !== file.mimeType
    )
      throw conflict('Upload does not match the declared file');
    // The copy only succeeds while the staged object is still the one checked above.
    const key = finalKey(file);
    if (
      !stored.etag ||
      !(await store.copy({ from: file.key, to: key, ifMatch: stored.etag }))
    )
      throw conflict('Upload changed during confirmation');
    let row;
    try {
      row = await mutate(async (db) => {
        const { item } = await pending(db);
        // Only one attempt moves the row out of pending; the rest discard their copy.
        const { count } = await db.file.updateMany({
          where: { id, status: 'pending' },
          data: { status: 'ready', key },
        });
        if (count === 0) throw conflict('File is already confirmed');
        await logActivity(db, item.id, actor.id, {
          action: 'file.added',
          metadata: { fileId: id },
        });
        return db.file.findUniqueOrThrow({ where: { id } });
      });
    } catch (err) {
      await discardUnlessCommitted(id, key, discard, req.log);
      throw err;
    }
    await discard([file.key]);
    send(res, fileSchema, row);
  });
  files.get('/:fileId/download', async (req, res) => {
    const store = requireStorage(storage);
    const id = domainIdSchema.parse(req.params.fileId);
    const file = await read(async (db) => {
      const context = await fileContext(db, res.locals.user, id);
      if (context.file.status !== 'ready') throw missing();
      return context.file;
    });
    send(
      res,
      fileDownloadSchema,
      await store.presignDownload({
        key: file.key,
        fileName: file.name,
        contentType: file.mimeType,
      }),
    );
  });
  // Uploaders remove their own files; board owners and global admins moderate.
  files.delete('/:fileId', async (req, res) => {
    const id = domainIdSchema.parse(req.params.fileId),
      actor = res.locals.user;
    const key = await mutate(async (db) => {
      const { file, item, capabilities } = await fileContext(
        db,
        actor,
        id,
        'file.write',
      );
      if (
        file.uploaderId !== actor.id &&
        !capabilities.includes('board.members.manage')
      )
        throw forbidden();
      await db.file.delete({ where: { id } });
      if (file.status === 'ready')
        await logActivity(db, item.id, actor.id, {
          action: 'file.removed',
          metadata: { fileId: id },
        });
      return file.key;
    });
    await discard([key]);
    res.sendStatus(204);
  });
  return { itemFiles, commentFiles, files };
}
