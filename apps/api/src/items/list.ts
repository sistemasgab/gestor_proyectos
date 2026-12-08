import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  domainIdSchema,
  itemListQuerySchema,
  type BoardAction,
} from '@gab/shared';
import { forbidden, missing, type AccessDb } from '../access/index.js';
import { page, pageQuery } from '../access/page.js';
import { translateFilters, substringPattern } from './filters.js';

const position = z.string().regex(/^[A-Za-z0-9]+$/);
const cursorKey = z.templateLiteral([
  position,
  ':',
  position,
  ':',
  domainIdSchema,
]);
const order = 'g.position COLLATE "C", i.position COLLATE "C", i.id';
// Values keyed by column id, limited to active columns.
const values = `COALESCE((SELECT jsonb_object_agg(v."columnId", v.value)
                 FROM "ColumnValue" v JOIN "Column" c ON c.id = v."columnId"
                 WHERE v."itemId" = i.id AND c."archivedAt" IS NULL), '{}'::jsonb) AS values`;

export async function activeValues(db: AccessDb, itemId: string) {
  const [row] = await db.$queryRawUnsafe<{ values: Record<string, unknown> }[]>(
    `SELECT ${values} FROM "Item" i WHERE i.id = $1::uuid`,
    itemId,
  );
  return row?.values ?? {};
}

export async function itemPage(
  db: AccessDb,
  boardId: string,
  actorId: string,
  capabilities: readonly BoardAction[],
  query: unknown,
) {
  const {
    groupId,
    q,
    archived,
    filter = [],
  } = itemListQuerySchema.parse(query);
  const archivedOnly = archived === 'true';
  if (archivedOnly && !capabilities.includes('item.write')) throw forbidden();
  if (
    groupId &&
    !(await db.group.findFirst({
      where: { id: groupId, boardId },
      select: { id: true },
    }))
  )
    throw missing();

  const columns = filter.length
    ? await db.column.findMany({
        where: {
          boardId,
          archivedAt: null,
          id: { in: filter.map((f) => f.columnId) },
        },
        select: { id: true, type: true },
      })
    : [];
  const { sql, params } = translateFilters(columns, filter, actorId);
  const bind = (v: string | number) => '$' + args.push(v);
  const args: (string | number)[] = [...params];
  // Keep even large filter sets inside the shared cursor length limit.
  const scope =
    'items:' +
    createHash('sha256')
      .update(
        JSON.stringify([boardId, actorId, archivedOnly, groupId, q, filter]),
      )
      .digest('base64url');
  const { after, limit } = pageQuery(query, scope, cursorKey);
  const predicates = [
    `i."boardId" = ${bind(boardId)}::uuid`,
    archivedOnly
      ? 'i."archivedAt" IS NOT NULL'
      : 'i."archivedAt" IS NULL AND g."archivedAt" IS NULL',
  ];
  if (sql) predicates.push(sql);
  if (groupId) predicates.push(`i."groupId" = ${bind(groupId)}::uuid`);
  if (q) predicates.push(`i.name ILIKE ${bind(substringPattern(q))}`);
  if (after) {
    const [group, item, id] = after.split(':') as [string, string, string];
    predicates.push(
      `(${order}) > (${bind(group)}, ${bind(item)}, ${bind(id)}::uuid)`,
    );
  }
  const rows = await db.$queryRawUnsafe<
    { id: string; groupPosition: string; position: string }[]
  >(
    `SELECT i.*, g.position AS "groupPosition", ${values}
     FROM "Item" i JOIN "Group" g ON g.id = i."groupId"
     WHERE ${predicates.join(' AND ')} ORDER BY ${order} LIMIT ${bind(limit + 1)}`,
    ...args,
  );
  return page(rows, limit, scope, (r) =>
    [r.groupPosition, r.position, r.id].join(':'),
  );
}
