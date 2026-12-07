import { Router } from 'express';
import { getPrismaClient } from '@gab/db';
import {
  groupSchema,
  createGroupSchema,
  updateGroupSchema,
  domainIdSchema,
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

export const boardGroups = Router();
export const groups = Router();

boardGroups.get('/:boardId/groups', async (req, res) => {
  const boardId = domainIdSchema.parse(req.params.boardId);
  const result = await getPrismaClient().$transaction(
    async (db) => {
      const { capabilities } = await boardAccess(db, res.locals.user, boardId);
      return positionPage(db, 'Group', boardId, req.query, capabilities);
    },
    { isolationLevel: 'RepeatableRead' },
  );
  send(res, paginatedResponseSchema(groupSchema), result);
});

boardGroups.post('/:boardId/groups', async (req, res) => {
  const boardId = domainIdSchema.parse(req.params.boardId);
  await createIdempotently(req, res, groupSchema, async (db) => {
    await boardAccess(db, res.locals.user, boardId, 'group.write');
    const { placement, ...data } = createGroupSchema.parse(req.body);

    const position = await allocatePosition(db, 'Group', boardId, placement);
    return db.group.create({ data: { ...data, boardId, position } });
  });
});

groups.patch('/:groupId', async (req, res) => {
  const id = domainIdSchema.parse(req.params.groupId);
  const result = await mutate(async (db) => {
    const row = await db.group.findUnique({ where: { id } });
    if (!row) throw missing();
    await boardAccess(db, res.locals.user, row.boardId, 'group.write');
    const patch = updateGroupSchema.parse(req.body);
    assertWritable(row.archivedAt, patch);
    const { placement, archived, ...data } = patch;
    const position = placement
      ? await allocatePosition(db, 'Group', row.boardId, placement, id)
      : undefined;
    return db.group.update({
      where: { id },
      data: {
        ...data,
        position,
        archivedAt:
          archived === undefined ? undefined : archived ? new Date() : null,
      },
    });
  });
  send(res, groupSchema, result);
});
groups.delete('/:groupId', async (req, res) => {
  const id = domainIdSchema.parse(req.params.groupId);
  await mutate(async (db) => {
    const row = await db.group.findUnique({ where: { id } });
    if (!row) throw missing();
    await boardAccess(db, res.locals.user, row.boardId, 'group.write');
    if (!row.archivedAt)
      await db.group.update({
        where: { id },
        data: { archivedAt: new Date() },
      });
  });
  res.sendStatus(204);
});
