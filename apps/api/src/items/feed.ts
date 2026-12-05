import { getPrismaClient } from '@gab/db';
import { domainIdSchema } from '@gab/shared';
import { z } from 'zod';
import type { SessionUser } from '../auth.js';
import { boardAccess, missing } from '../access/index.js';
import { page, pageQuery } from '../access/page.js';

const key = z.templateLiteral([
  z.iso.datetime({ precision: 3 }),
  '|',
  domainIdSchema,
]);
const rowKey = (row: { createdAt: Date; id: string }) =>
  row.createdAt.toISOString() + '|' + row.id;

export function itemFeed(
  feed: 'comments' | 'activity',
  itemId: string,
  actor: SessionUser,
  query: unknown,
) {
  return getPrismaClient().$transaction(
    async (db) => {
      const item = await db.item.findUnique({
        where: { id: itemId },
        select: { id: true, boardId: true },
      });
      if (!item) throw missing();
      await boardAccess(db, actor, item.boardId);
      const scope = JSON.stringify([feed, item.id, actor.id]);
      const { after, limit } = pageQuery(query, scope, key);
      const [time, id] = after?.split('|') ?? [];
      const comparison = feed === 'comments' ? 'gt' : 'lt';
      const direction: 'asc' | 'desc' = feed === 'comments' ? 'asc' : 'desc';
      const boundary =
        time && id
          ? {
              OR: [
                { createdAt: { [comparison]: new Date(time) } },
                { createdAt: new Date(time), id: { [comparison]: id } },
              ],
            }
          : {};
      const paging = {
        orderBy: [{ createdAt: direction }, { id: direction }],
        take: limit + 1,
      };
      if (feed === 'comments') {
        const rows = await db.comment.findMany({
          where: { itemId: item.id, ...boundary },
          ...paging,
        });
        return page(rows, limit, scope, rowKey);
      }
      const rows = await db.activityLog.findMany({
        where: { entityType: 'item', entityId: item.id, ...boundary },
        ...paging,
      });
      return page(rows, limit, scope, rowKey);
    },
    { isolationLevel: 'RepeatableRead' },
  );
}
