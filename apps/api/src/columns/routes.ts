import { Router } from 'express';
import { getPrismaClient } from '@gab/db';
import {
  columnSchema,
  createColumnSchema,
  updateColumnSchema,
  domainIdSchema,
  columnSettingsSchemas,
  paginatedResponseSchema,
} from '@gab/shared';
import {
  mutate,
  boardAccess,
  missing,
  assertWritable,
} from '../access/index.js';
import { send } from '../access/response.js';
import { createIdempotently } from '../idempotency/index.js';
import { allocatePosition, positionPage } from '../access/position.js';

export const boardColumns = Router();
export const columns = Router();

boardColumns.get('/:boardId/columns', async (req, res) => {
  const boardId = domainIdSchema.parse(req.params.boardId);
  const result = await getPrismaClient().$transaction(
    async (db) => {
      const { capabilities } = await boardAccess(db, res.locals.user, boardId);
      return positionPage(db, 'Column', boardId, req.query, capabilities);
    },
    { isolationLevel: 'RepeatableRead' },
  );
  send(res, paginatedResponseSchema(columnSchema), result);
});

boardColumns.post('/:boardId/columns', async (req, res) => {
  const boardId = domainIdSchema.parse(req.params.boardId);
  await createIdempotently(req, res, columnSchema, async (db) => {
    await boardAccess(db, res.locals.user, boardId, 'column.write');
    const { placement, ...data } = createColumnSchema.parse(req.body);

    const position = await allocatePosition(db, 'Column', boardId, placement);
    return db.column.create({ data: { ...data, boardId, position } });
  });
});

columns.patch('/:columnId', async (req, res) => {
  const id = domainIdSchema.parse(req.params.columnId);
  const result = await mutate(async (db) => {
    const row = await db.column.findUnique({ where: { id } });
    if (!row) throw missing();
    await boardAccess(db, res.locals.user, row.boardId, 'column.write');
    const patch = updateColumnSchema.parse(req.body);
    assertWritable(row.archivedAt, patch);
    const { placement, archived, settings, ...data } = patch;
    const position = placement
      ? await allocatePosition(db, 'Column', row.boardId, placement, id)
      : undefined;
    return db.column.update({
      where: { id },
      data: {
        ...data,
        position,
        settings: settings && columnSettingsSchemas[row.type].parse(settings),
        archivedAt:
          archived === undefined ? undefined : archived ? new Date() : null,
      },
    });
  });
  send(res, columnSchema, result);
});
columns.delete('/:columnId', async (req, res) => {
  const id = domainIdSchema.parse(req.params.columnId);
  await mutate(async (db) => {
    const row = await db.column.findUnique({ where: { id } });
    if (!row) throw missing();
    await boardAccess(db, res.locals.user, row.boardId, 'column.write');
    if (!row.archivedAt)
      await db.column.update({
        where: { id },
        data: { archivedAt: new Date() },
      });
  });
  res.sendStatus(204);
});
