import { paginationQuerySchema } from '@gab/shared';
import { z } from 'zod';

// Seek by immutable unique key; a deleted boundary row does not break a cursor.
export function pageQuery(
  query: unknown,
  scope: string,
  key: z.ZodType<string>,
) {
  const { cursor, limit } = paginationQuerySchema.parse(query);
  if (!cursor) return { limit, after: undefined };
  const decode = z
    .base64url()
    .transform((s, ctx) => {
      try {
        return JSON.parse(Buffer.from(s, 'base64url').toString()) as unknown;
      } catch {
        ctx.addIssue({ code: 'custom', message: 'Invalid cursor' });
        return z.NEVER;
      }
    })
    .pipe(z.tuple([z.literal(scope), key]));
  return { limit, after: decode.parse(cursor)[1] };
}
export function page<T>(
  rows: T[],
  limit: number,
  scope: string,
  id: (row: T) => string,
) {
  const items = rows.slice(0, limit);
  const nextCursor =
    rows.length > limit
      ? Buffer.from(
          JSON.stringify([scope, id(items[items.length - 1]!)]),
        ).toString('base64url')
      : null;
  return { items, nextCursor };
}
