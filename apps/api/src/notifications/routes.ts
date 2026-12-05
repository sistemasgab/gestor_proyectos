import { Router } from 'express';
import { z } from 'zod';
import { getPrismaClient } from '@gab/db';
import {
  domainIdSchema,
  notificationSchema,
  notificationPageSchema,
  notificationQuerySchema,
  notificationReadSchema,
  notificationPreferencesSchema,
  unreadCountSchema,
} from '@gab/shared';
import { mutate, visibleBoards } from '../access/index.js';
import { page, pageQuery } from '../access/page.js';
import { send } from '../access/response.js';
import type { SessionUser } from '../auth.js';

export const notifications = Router();
export const preferences = Router();
const selectItem = { item: { select: { boardId: true, name: true } } };
function visible(user: SessionUser) {
  return {
    recipientId: user.id,
    item: { archivedAt: null, board: visibleBoards(user) },
  };
}
function entry<T extends { item: { name: string; boardId: string } | null }>({
  item,
  ...row
}: T) {
  if (!item) throw new Error('Expected visible item');
  return { ...row, itemName: item.name, boardId: item.boardId };
}
const key = z.templateLiteral([
  z.iso.datetime({ precision: 3 }),
  '|',
  domainIdSchema,
]);
notifications.get('/', async (req, res) => {
  const user = res.locals.user;
  const query = notificationQuerySchema.parse(req.query);
  const unread = query.unread === 'true';
  const scope = JSON.stringify(['notifications', user.id, unread]);
  const { limit, after } = pageQuery(query, scope, key);
  const [time, id] = after?.split('|') ?? [];
  const rows = await getPrismaClient().$transaction(
    (db) =>
      db.notification.findMany({
        where: {
          ...visible(user),
          ...(unread ? { readAt: null } : {}),
          ...(time && id
            ? {
                OR: [
                  { createdAt: { lt: new Date(time) } },
                  { createdAt: new Date(time), id: { lt: id } },
                ],
              }
            : {}),
        },
        include: selectItem,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
      }),
    { isolationLevel: 'RepeatableRead' },
  );
  send(
    res,
    notificationPageSchema,
    page(
      rows.map(entry),
      limit,
      scope,
      (row) => row.createdAt.toISOString() + '|' + row.id,
    ),
  );
});
notifications.get('/unread-count', async (_req, res) => {
  const count = await getPrismaClient().notification.count({
    where: { ...visible(res.locals.user), readAt: null },
  });
  send(res, unreadCountSchema, { count });
});
notifications.post('/read-all', async (_req, res) => {
  await mutate((db) =>
    db.notification.updateMany({
      where: { ...visible(res.locals.user), readAt: null },
      data: { readAt: new Date() },
    }),
  );
  res.sendStatus(204);
});
notifications.patch('/:notificationId', async (req, res) => {
  const id = domainIdSchema.parse(req.params.notificationId);
  const { read } = notificationReadSchema.parse(req.body);
  const where = { ...visible(res.locals.user), id };
  const row = await mutate(async (db) => {
    await db.notification.updateMany({
      where: { ...where, readAt: read ? null : { not: null } },
      data: { readAt: read ? new Date() : null },
    });
    return db.notification.findFirstOrThrow({ where, include: selectItem });
  });
  send(res, notificationSchema, entry(row));
});
const preferenceSelect = { notificationEmails: true };
preferences.get('/', async (_req, res) => {
  const row = await getPrismaClient().userPreference.findUnique({
    where: { userId: res.locals.user.id },
    select: preferenceSelect,
  });
  send(res, notificationPreferencesSchema, row ?? { notificationEmails: true });
});
preferences.patch('/', async (req, res) => {
  const data = notificationPreferencesSchema.parse(req.body);
  const userId = res.locals.user.id;
  const row = await mutate((db) =>
    db.userPreference.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
      select: preferenceSelect,
    }),
  );
  send(res, notificationPreferencesSchema, row);
});
