import { Router } from 'express';
import { getPrismaClient } from '@gab/db';
import {
  itemPageSchema,
  parseColumnValue,
  storedColumnValueSchema,
  setColumnValueSchema,
  itemSchema,
  createItemSchema,
  updateItemSchema,
  domainIdSchema,
} from '@gab/shared';
import {
  mutate,
  boardAccess,
  missing,
  conflict,
  assertWritable,
  type AccessDb,
} from '../access/index.js';
import { send } from '../access/response.js';
import { allocatePosition } from '../access/position.js';

import { itemPage } from './list.js';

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

boardItems.get('/:boardId/items', async (req, res) => {
  const boardId = domainIdSchema.parse(req.params.boardId);
  const actor = res.locals.user;
  const result = await getPrismaClient().$transaction(
    async (db) => {
      const { capabilities } = await boardAccess(db, actor, boardId);
      return itemPage(db, boardId, actor.id, capabilities, req.query);
    },
    { isolationLevel: 'RepeatableRead' },
  );
  send(res, itemPageSchema, result);
});

items.patch('/:itemId/columns/:columnId', async (req, res) => {
  const itemId = domainIdSchema.parse(req.params.itemId),
    columnId = domainIdSchema.parse(req.params.columnId);
  const actor = res.locals.user;
  const row = await mutate(async (db) => {
    const item = await db.item.findUnique({ where: { id: itemId } });
    if (!item) throw missing();
    const { board } = await boardAccess(db, actor, item.boardId, 'item.write');
    const column = await db.column.findUnique({
      where: { id_boardId: { id: columnId, boardId: board.id } },
    });
    if (!column) throw missing();
    assertWritable(item.archivedAt);
    assertWritable(column.archivedAt);
    const input = setColumnValueSchema.parse(req.body);
    if (input.value === null && column.type !== 'files') {
      await db.columnValue.deleteMany({ where: { itemId, columnId } });
      return null;
    }
    const value = parseColumnValue(column.type, column.settings, input.value);
    if (typeof value === 'object' && 'userIds' in value) {
      const count = await db.workspaceMember.count({
        where: {
          workspaceId: board.workspaceId,
          userId: { in: value.userIds },
        },
      });
      if (count !== value.userIds.length)
        throw conflict('Every assigned user must be a workspace member');
    }
    const data = { value, updatedById: actor.id };
    return db.columnValue.upsert({
      where: { itemId_columnId: { itemId, columnId } },
      create: { itemId, columnId, boardId: board.id, ...data },
      update: data,
    });
  });
  if (!row) return res.sendStatus(204);
  send(res, storedColumnValueSchema, row);
});
