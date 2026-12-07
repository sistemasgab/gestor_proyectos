import { createHash } from 'node:crypto';
import { getPrismaClient } from '@gab/db';
import { IDEMPOTENCY_KEY_HEADER, idempotencyKeySchema } from '@gab/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { mutate, type AccessDb } from '../access/index.js';
import { AppError } from '../errors.js';

export const REPLAYED_HEADER = 'Idempotent-Replayed';
const TTL_MS = 24 * 60 * 60 * 1000;
const STATUS = 201;

interface Options<T> {
  /** The resource to send; defaults to the operation's result. */
  response?: (result: T) => unknown;
  /** Side effects after commit; a replay never runs them again. */
  after?: (result: T) => void;
}
type Body = Parameters<AccessDb['idempotencyKey']['create']>[0]['data']['body'];
interface Stored {
  method: string;
  path: string;
  requestHash: string;
  status: number;
  body: unknown;
}

// Mirrors `send`: the stored body is exactly the JSON the first response carried.
function wire(schema: z.ZodType, value: unknown) {
  const parsed = schema.safeParse(JSON.parse(JSON.stringify(value)));
  if (!parsed.success)
    throw new Error('Invalid resource response', { cause: parsed.error });
  return parsed.data as Body;
}
// Object key order must not change the hash of an otherwise identical body.
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [
          key,
          canonical((value as Record<string, unknown>)[key]),
        ]),
    );
  return value;
}
function readKey(req: Request) {
  const header = req.get(IDEMPOTENCY_KEY_HEADER);
  if (header === undefined) return undefined;
  const parsed = idempotencyKeySchema.safeParse(header);
  if (!parsed.success)
    throw new AppError(
      'VALIDATION_ERROR',
      400,
      'Invalid Idempotency-Key header',
      [
        {
          path: ['headers', IDEMPOTENCY_KEY_HEADER],
          code: 'invalid_format',
          message: 'Use 1-255 visible ASCII characters',
        },
      ],
    );
  return parsed.data;
}

/**
 * Runs a create in one serializable transaction and answers 201. With an
 * Idempotency-Key header, the key (per user) is stored in that transaction
 * with the response, and a retry within 24 h replays it without running the
 * operation or its side effects again.
 */
export async function createIdempotently<T>(
  req: Request,
  res: Response,
  schema: z.ZodType,
  operation: (db: AccessDb) => Promise<T>,
  { response = (result) => result, after }: Options<T> = {},
) {
  const key = readKey(req);
  if (key === undefined) {
    const result = await mutate(operation);
    after?.(result);
    return respond(res, wire(schema, response(result)));
  }
  const userId: string = res.locals.user.id;
  const method = req.method;
  const path = req.baseUrl + req.path;
  const requestHash = createHash('sha256')
    .update(JSON.stringify([method, path, canonical(req.body ?? null)]))
    .digest('hex');
  const request = { method, path, requestHash };
  const cutoff = new Date(Date.now() - TTL_MS);
  const where = { userId_key: { userId, key } };
  const lookup = () =>
    getPrismaClient().idempotencyKey.findFirst({
      where: { userId, key, createdAt: { gte: cutoff } },
    });

  const stored = await lookup();
  if (stored) return replay(res, stored, request);
  let created: { result: T; body: Body };
  try {
    created = await mutate(async (db) => {
      await db.idempotencyKey.deleteMany({
        where: { userId, createdAt: { lt: cutoff } },
      });
      // Insert first: a concurrent duplicate blocks on the primary key and
      // fails instead of running the operation a second time.
      await db.idempotencyKey.create({
        data: { userId, key, ...request, status: STATUS, body: {} },
      });
      const result = await operation(db);
      const body = wire(schema, response(result));
      await db.idempotencyKey.update({ where, data: { body } });
      return { result, body };
    });
  } catch (error) {
    // A concurrent request with this key committed first: replay its response.
    if (error instanceof AppError && error.code === 'CONFLICT') {
      const winner = await lookup();
      if (winner) return replay(res, winner, request);
    }
    throw error;
  }
  after?.(created.result);
  respond(res, created.body);
}

function respond(res: Response, body: unknown, status = STATUS) {
  res.status(status).set('Cache-Control', 'no-store').json(body);
}
function replay(
  res: Response,
  stored: Stored,
  request: Pick<Stored, 'method' | 'path' | 'requestHash'>,
) {
  if (
    stored.method !== request.method ||
    stored.path !== request.path ||
    stored.requestHash !== request.requestHash
  )
    throw new AppError(
      'IDEMPOTENCY_KEY_REUSED',
      422,
      'Idempotency-Key was already used for a different request',
    );
  res.set(REPLAYED_HEADER, 'true');
  respond(res, stored.body, stored.status);
}
