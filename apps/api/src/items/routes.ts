import { Router } from 'express';
import { getPrismaClient } from '@gab/db';
import {
  itemSchema,
  createItemSchema,
  updateItemSchema,
  domainIdSchema,
} from '@gab/shared';
import {
  mutate,
  boardAccess,
  missing,
  assertWritable,
  type AccessDb,
} from '../access/index.js';
import { send } from '../access/response.js';
import { allocatePosition } from '../access/position.js';

export const boardItems = Router();
export const items = Router();

async function writableGroup(db: AccessDb, boardId: string, id: string) {
  const group = await db.group.findUnique({
    where: { id_boardId: { id, boardId } },
  });
  if (!group) throw missing();
  assertWritable(group.archivedAt);
}

boardItems.post('/:boardId/items', async (req, res) => {
  const boardId = domainIdSchema.parse(req.params.boardId);
  const row = await mutate(async (db) => {
    await boardAccess(db, res.locals.user, boardId, 'item.write');
    const { placement, ...data } = createItemSchema.parse(req.body);
    await writableGroup(db, boardId, data.groupId);
    const position = await allocatePosition(
      db,
      'Item',
      data.groupId,
      placement,
    );
    return db.item.create({
      data: { ...data, boardId, position, createdById: res.locals.user.id },
    });
  });
  send(res.status(201), itemSchema, row);
});

items.get('/:itemId', async (req, res) => {
  const id = domainIdSchema.parse(req.params.itemId);
  const row = await getPrismaClient().$transaction(
    async (db) => {
      const item = await db.item.findUnique({ where: { id } });
      if (!item) throw missing();
      await boardAccess(db, res.locals.user, item.boardId);
      return item;
    },
    { isolationLevel: 'RepeatableRead' },
  );
  send(res, itemSchema, row);
});

items.patch('/:itemId', async (req, res) => {
  const id = domainIdSchema.parse(req.params.itemId);
  const result = await mutate(async (db) => {
    const row = await db.item.findUnique({ where: { id } });
    if (!row) throw missing();
    await boardAccess(db, res.locals.user, row.boardId, 'item.write');
    const patch = updateItemSchema.parse(req.body);
    assertWritable(row.archivedAt, patch);
    const { placement, archived, ...data } = patch;

    // UUIDs are case-insensitive; stored ids are lowercase.
    const groupId = (data.groupId ?? row.groupId).toLowerCase();
    // Restoring an item must not resurface it inside an archived group.
    if (data.groupId || placement || archived === false)
      await writableGroup(db, row.boardId, groupId);
    const position =
      placement || groupId !== row.groupId
        ? await allocatePosition(db, 'Item', groupId, placement, id)
        : undefined;
    return db.item.update({
      where: { id },
      data: {
        ...data,
        position,
        archivedAt:
          archived === undefined ? undefined : archived ? new Date() : null,
      },
    });
  });
  send(res, itemSchema, result);
});
items.delete('/:itemId', async (req, res) => {
  const id = domainIdSchema.parse(req.params.itemId);
  await mutate(async (db) => {
    const row = await db.item.findUnique({ where: { id } });
    if (!row) throw missing();
    await boardAccess(db, res.locals.user, row.boardId, 'item.write');
    if (!row.archivedAt)
      await db.item.update({ where: { id }, data: { archivedAt: new Date() } });
  });
  res.sendStatus(204);
});
