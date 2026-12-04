import { accountRoleSchema } from '@gab/shared';
import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import { AppError } from './errors.js';

export const sessionUserSchema = z.object({
  id: z.string(),
  email: z.email(),
  name: z.string(),
  role: accountRoleSchema,
});
export type SessionUser = z.infer<typeof sessionUserSchema>;
export type SessionResolver = (req: Request) => Promise<SessionUser | null>;
export function parseSessionUser(value: unknown): SessionUser {
  const result = sessionUserSchema.safeParse(value);
  if (!result.success)
    throw new Error('Session resolver returned an invalid user');
  return result.data;
}
export function requireAuth(resolve: SessionResolver): RequestHandler {
  return async (req, res, next) => {
    let user: SessionUser | null;
    try {
      user = await resolve(req);
    } catch (error) {
      // Resolver data is server-owned; its validation errors are not request errors.
      if (error instanceof z.ZodError)
        throw new Error('Session resolver failed to validate its data');
      throw error;
    }
    if (user === null)
      throw new AppError('UNAUTHENTICATED', 401, 'Authentication required');
    res.locals.user = parseSessionUser(user);
    next();
  };
}
