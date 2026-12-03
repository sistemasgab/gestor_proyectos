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
export function requireAuth(resolve: SessionResolver): RequestHandler {
  return async (req, res, next) => {
    const user = await resolve(req);
    if (!user)
      throw new AppError('UNAUTHENTICATED', 401, 'Authentication required');
    res.locals.user = sessionUserSchema.parse(user);
    next();
  };
}
