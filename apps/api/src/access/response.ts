import type { Response } from 'express';
import type { z } from 'zod';

// Validate the wire representation (Prisma timestamps serialize to ISO strings).
// A contract mismatch is a server fault, never a caller validation error.
// Resources are per-user and access can be revoked, so no cache may keep them.
export function send(res: Response, schema: z.ZodType, value: unknown) {
  const parsed = schema.safeParse(JSON.parse(JSON.stringify(value)));
  if (!parsed.success)
    throw new Error('Invalid resource response', { cause: parsed.error });
  res.set('Cache-Control', 'no-store').json(parsed.data);
}
