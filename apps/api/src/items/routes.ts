import {
  onAssignment,
  type ScheduleNotifications,
} from '../notifications/create.js';
import { isDeepStrictEqual } from 'node:util';
import { logActivity } from './activity.js';
import { Router } from 'express';
import { getPrismaClient } from '@gab/db';
import {
  itemPageSchema,
  parseColumnValue,
  storedColumnValueSchema,
  setColumnValueSchema,
  itemSchema,
  itemWithValuesSchema,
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
import { createIdempotently } from '../idempotency/index.js';
import { allocatePosition } from '../access/position.js';

import { activeValues, itemPage } from './list.js';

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
  await createIdempotently(req, res, itemSchema, async (db) => {
    await boardAccess(db, res.locals.user, boardId, 'item.write');
    const { placement, ...data } = createItemSchema.parse(req.body);
    await writableGroup(db, boardId, data.groupId);
    const position = await allocatePosition(
      db,
      'Item',
      data.groupId,
      placement,
    );
    const item = await db.item.create({
      data: { ...data, boardId, position, createdById: res.locals.user.id },
    });
    await logActivity(db, item.id, res.locals.user.id, {
      action: 'item.created',
      metadata: null,
    });
    return item;
  });
});

items.get('/:itemId', async (req, res) => {
  const id = domainIdSchema.parse(req.params.itemId);
  const row = await getPrismaClient().$transaction(
    async (db) => {
      const item = await db.item.findUnique({ where: { id } });
      if (!item) throw missing();
      await boardAccess(db, res.locals.user, item.boardId);
      return { ...item, values: await activeValues(db, id) };
    },
    { isolationLevel: 'RepeatableRead' },
  );
  send(res, itemWithValuesSchema, row);
});

items.patch('/:itemId', async (req, res) => {
  const id = domainIdSchema.parse(req.params.itemId);
  const result = await mutate(async (db) => {
    const row = await db.item.findUnique({ where: { id } });
    if (!row) throw missing();
    await boardAccess(db, res.locals.user, row.boardId, 'item.write');
    const patch = updateItemSchema.parse(req.body);
    if (
      row.archivedAt &&
      patch.archived === true &&
      Object.keys(patch).length === 1
    )
      return row;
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
    if (
      (data.name ?? row.name) === row.name &&
      groupId === row.groupId &&
      (position ?? row.position) === row.position &&
      (archived ?? Boolean(row.archivedAt)) === Boolean(row.archivedAt)
    )
      return row;
    const updated = await db.item.update({
      where: { id },
      data: {
        ...data,
        position,
        archivedAt:
          archived === undefined ? undefined : archived ? new Date() : null,
      },
    });
    const actorId = res.locals.user.id;
    if (updated.name !== row.name)
      await logActivity(db, row.id, actorId, {
        action: 'item.renamed',
        metadata: null,
      });
    if (updated.groupId !== row.groupId)
      await logActivity(db, row.id, actorId, {
        action: 'item.moved',
        metadata: { fromGroupId: row.groupId, toGroupId: updated.groupId },
      });
    if (!!updated.archivedAt !== !!row.archivedAt)
      await logActivity(db, row.id, actorId, {
        action: updated.archivedAt ? 'item.archived' : 'item.restored',
        metadata: null,
      });
    return updated;
  });
  send(res, itemSchema, result);
});
items.delete('/:itemId', async (req, res) => {
  const id = domainIdSchema.parse(req.params.itemId);
  await mutate(async (db) => {
    const row = await db.item.findUnique({ where: { id } });
    if (!row) throw missing();
    await boardAccess(db, res.locals.user, row.boardId, 'item.write');
    if (!row.archivedAt) {
      await db.item.update({ where: { id }, data: { archivedAt: new Date() } });
      await logActivity(db, row.id, res.locals.user.id, {
        action: 'item.archived',
        metadata: null,
      });
    }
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

export function itemValues(schedule: ScheduleNotifications) {
  return Router().patch('/:itemId/columns/:columnId', async (req, res) => {
    const itemId = domainIdSchema.parse(req.params.itemId),
      columnId = domainIdSchema.parse(req.params.columnId);
    const actor = res.locals.user;
    const { row, deliveries } = await mutate(async (db) => {
      const item = await db.item.findUnique({ where: { id: itemId } });
      if (!item) throw missing();
      const { board } = await boardAccess(
        db,
        actor,
        item.boardId,
        'item.write',
      );
      const column = await db.column.findUnique({
        where: { id_boardId: { id: columnId, boardId: board.id } },
      });
      if (!column) throw missing();
      assertWritable(item.archivedAt);
      assertWritable(column.archivedAt);
      const input = setColumnValueSchema.parse(req.body);
      if (input.value === null && column.type !== 'files') {
        const { count } = await db.columnValue.deleteMany({
          where: { itemId, columnId },
        });
        if (count)
          await logActivity(db, item.id, actor.id, {
            action: 'item.value_cleared',
            metadata: { columnId: column.id },
          });
        return { row: null, deliveries: [] };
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
      const where = { itemId_columnId: { itemId, columnId } };
      const previous = await db.columnValue.findUnique({ where });
      if (previous && isDeepStrictEqual(previous.value, value))
        return { row: previous, deliveries: [] };
      await logActivity(db, item.id, actor.id, {
        action: 'item.value_set',
        metadata: { columnId: column.id },
      });
      const data = { value, updatedById: actor.id };
      const row = await db.columnValue.upsert({
        where,
        create: { itemId, columnId, boardId: board.id, ...data },
        update: data,
      });
      const deliveries =
        typeof value === 'object' && 'userIds' in value
          ? await onAssignment(
              db,
              board,
              item,
              actor.id,
              previous?.value,
              value.userIds,
            )
          : [];
      return { row, deliveries };
    });
    schedule(deliveries);
    if (!row) return res.sendStatus(204);
    send(res, storedColumnValueSchema, row);
  });
}
