import {
  archivedListQuerySchema,
  domainIdSchema,
  placementSchema,
  type BoardAction,
} from '@gab/shared';
import { generateKeyBetween } from 'fractional-indexing';
import { z } from 'zod';
import { conflict, forbidden, missing, type AccessDb } from './index.js';
import { page, pageQuery } from './page.js';

// Only these fixed SQL identifiers are interpolated. All request values are bound.
const containers = {
  Group: '"boardId"',
  Column: '"boardId"',
  Item: '"groupId"',
} as const;
type Kind = keyof typeof containers;
type Key = { id: string; position: string };
type Neighbor = Key & { archivedAt: Date | null };
const position = 'position COLLATE "C"';

export async function allocatePosition(
  db: AccessDb,
  kind: Kind,
  containerId: string,
  placement?: z.infer<typeof placementSchema>,
  movingId?: string,
) {
  const siblings = `FROM "${kind}" WHERE ${containers[kind]} = $1::uuid AND id IS DISTINCT FROM $2::uuid`;
  const { afterId, beforeId } = placement ?? {};
  const anchors =
    afterId || beforeId
      ? await db.$queryRawUnsafe<Neighbor[]>(
          `SELECT id, position, "archivedAt" ${siblings} AND id IN ($3::uuid, $4::uuid)`,
          containerId,
          movingId ?? null,
          afterId ?? null,
          beforeId ?? null,
        )
      : [];
  function anchor(id?: string | null) {
    if (!id) return;
    if (id.toLowerCase() === movingId?.toLowerCase())
      throw conflict('Cannot place relative to itself');
    const row = anchors.find((row) => row.id === id.toLowerCase());
    if (!row) throw missing();
    if (row.archivedAt) throw conflict('Neighbor is archived');
    return row;
  }
  const after = anchor(afterId),
    before = anchor(beforeId);
  async function nearest(forward: boolean, from?: Key, activeOnly = false) {
    const direction = forward ? 'ASC' : 'DESC';
    const [row] = await db.$queryRawUnsafe<Key[]>(
      `SELECT id, position ${siblings} ${activeOnly ? 'AND "archivedAt" IS NULL' : ''}
       ${from ? `AND (${position}, id) ${forward ? '>' : '<'} ($3, $4::uuid)` : ''}
       ORDER BY ${position} ${direction}, id ${direction} LIMIT 1`,
      containerId,
      movingId ?? null,
      ...(from ? [from.position, from.id] : []),
    );
    return row;
  }
  // A null neighbor names that end of the list, so when both sides are given
  // they must still be adjacent among active siblings (stale views get 409).
  if (
    afterId !== undefined &&
    beforeId !== undefined &&
    (await nearest(true, after, true))?.id !== before?.id
  )
    throw conflict('Neighbors are not adjacent in the specified order');
  // Reserve archived keys too: restoring a row must not introduce a collision.
  const prepend = afterId === null;
  const left = after ?? (prepend ? undefined : await nearest(false, before));
  const right = after || prepend ? await nearest(true, after) : before;
  if (left && right && left.position >= right.position)
    throw conflict('No gap between positions');
  return generateKeyBetween(left?.position, right?.position);
}

const cursorKey = z.templateLiteral([
  z.string().regex(/^[A-Za-z0-9]+$/),
  ':',
  domainIdSchema,
]);
// Archived rows are listed only to maintainers, so they can find and restore them.
export async function positionPage(
  db: AccessDb,
  kind: 'Group' | 'Column',
  boardId: string,
  query: unknown,
  capabilities: readonly BoardAction[],
) {
  const archived = archivedListQuerySchema.parse(query).archived === 'true';
  const write = kind === 'Group' ? 'group.write' : 'column.write';
  if (archived && !capabilities.includes(write)) throw forbidden();
  const scope = kind + ':' + boardId + (archived ? ':archived' : '');
  const { after, limit } = pageQuery(query, scope, cursorKey);
  const rows = await db.$queryRawUnsafe<Key[]>(
    `SELECT * FROM "${kind}" WHERE "boardId" = $1::uuid AND "archivedAt" IS ${archived ? 'NOT ' : ''}NULL
     ${after ? `AND (${position}, id) > ($3, $4::uuid)` : ''}
     ORDER BY ${position}, id LIMIT $2`,
    boardId,
    limit + 1,
    ...(after ? after.split(':') : []),
  );
  return page(rows, limit, scope, (row) => row.position + ':' + row.id);
}
