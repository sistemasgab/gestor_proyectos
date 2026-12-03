import { randomInt, randomUUID } from 'node:crypto';
import { getPrismaClient } from '@gab/db';
import { resetLinkResponseSchema } from '@gab/shared';
import type { RequestHandler } from 'express';
import { z } from 'zod';
import type { Env } from '../env.js';
import { AppError } from '../errors.js';

// Better Auth uses 32 alphanumerics; locally seeded admins use UUIDs.
export const userIdSchema = z.union([
  z.string().regex(/^[A-Za-z0-9]{32}$/),
  z.uuid(),
]);
const params = z.object({ userId: userIdSchema });
const alphabet =
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
// Better Auth 1.7.29 contract: better-auth/dist/api/routes/password.mjs:73-78.
const RESET_TOKEN_LENGTH = 24;
const RESET_IDENTIFIER_PREFIX = 'reset-password:';
const WINDOW_MS = 15 * 60_000;

export function issueResetLink(env: Env): RequestHandler {
  return async (req, res) => {
    const actor = res.locals.user;
    if (actor.role !== 'admin')
      throw new AppError('FORBIDDEN', 403, 'Administrator required');
    const origin = req.get('origin');
    if (
      origin &&
      origin !== env.WEB_URL &&
      origin !== env.BETTER_AUTH_URL &&
      !env.TRUSTED_ORIGINS.includes(origin)
    )
      throw new AppError('FORBIDDEN', 403, 'Untrusted origin');
    const { userId } = params.parse(req.params);
    const db = getPrismaClient();
    // lastRequest stores the fixed-window start, not the latest request time.
    // The unique key serializes concurrent increments.
    // Keep this independent of issuance rollback so failed lookups count too.
    const now = Date.now(),
      cutoff = BigInt(now - WINDOW_MS);
    const admitted = await db.$executeRaw`
      INSERT INTO "rateLimit" ("id","key","count","lastRequest")
      VALUES (${randomUUID()}, ${'admin-reset-link:' + actor.id}, 1, ${BigInt(now)})
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE WHEN "rateLimit"."lastRequest" <= ${cutoff} THEN 1 ELSE "rateLimit"."count" + 1 END,
        "lastRequest" = CASE WHEN "rateLimit"."lastRequest" <= ${cutoff} THEN EXCLUDED."lastRequest" ELSE "rateLimit"."lastRequest" END
      WHERE "rateLimit"."lastRequest" <= ${cutoff} OR "rateLimit"."count" < ${env.RESET_LINK_RATE_LIMIT_MAX}`;
    if (!admitted)
      throw new AppError('RATE_LIMITED', 429, 'Too many reset-link requests');
    const result = await db.$transaction(async (tx) => {
      const [target] = await tx.$queryRaw<
        { banned: boolean | null; banExpires: Date | null }[]
      >`SELECT banned, "banExpires" FROM "user" WHERE id = ${userId} FOR UPDATE`;
      if (!target) throw new AppError('NOT_FOUND', 404, 'User not found');
      if (
        target.banned &&
        (!target.banExpires || target.banExpires.getTime() > Date.now())
      )
        throw new AppError('CONFLICT', 409, 'User is banned');
      const token = Array.from(
        { length: RESET_TOKEN_LENGTH },
        () => alphabet[randomInt(alphabet.length)],
      ).join('');
      const expiresAt = new Date(
        Date.now() + env.RESET_LINK_TTL_MINUTES * 60_000,
      );
      // The verification insert trigger rotates all prior links in this transaction.
      await tx.verification.create({
        data: {
          id: randomUUID(),
          identifier: RESET_IDENTIFIER_PREFIX + token,
          value: userId,
          expiresAt,
        },
      });
      await tx.activityLog.create({
        data: {
          actorId: actor.id,
          action: 'user.reset_link_created',
          entityType: 'user',
          entityId: userId,
        },
      });
      const url = new URL('/reset-password', env.WEB_URL);
      url.searchParams.set('token', token);
      return resetLinkResponseSchema.parse({
        url: url.href,
        expiresAt: expiresAt.toISOString(),
      });
    });
    res.set('Cache-Control', 'no-store').json(result);
  };
}
