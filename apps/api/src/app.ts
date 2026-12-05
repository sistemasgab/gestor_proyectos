import { comments, itemFeeds } from './comments/routes.js';
import { boardItems, items } from './items/routes.js';
import { boardColumns, columns } from './columns/routes.js';
import { boardGroups, groups } from './groups/routes.js';
import { workspaces } from './workspaces/routes.js';
import { boards } from './boards/routes.js';
import { issueResetLink } from './auth/reset-link.js';
import { toNodeHandler } from 'better-auth/node';
import { freshSessionResolver, type Auth } from './auth/config.js';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { requireAuth, type SessionResolver } from './auth.js';
import type { Env } from './env.js';
import { AppError, errorHandler } from './errors.js';
import { requestLogger } from './logging.js';
import { healthSchema, openapi } from './openapi.js';

interface Dependencies {
  auth?: Auth;
  env: Env;
  logger: Logger;
  resolveSession: SessionResolver;
  reportError?: (error: unknown) => void;
}
export function createApp({
  env,
  logger,
  resolveSession,
  reportError,
  auth,
}: Dependencies) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.NODE_ENV === 'production' ? 1 : false);
  app.use(
    requestLogger(logger),
    helmet(),
    cors({ origin: env.TRUSTED_ORIGINS, credentials: true }),
  );
  if (auth)
    app.all(
      '/api/auth/*splat',
      (req, _res, next) => {
        // Replace, never trust, the caller's private IP header. Express resolves the trusted hop.
        req.headers['x-gab-client-ip'] = req.ip ?? req.socket.remoteAddress;
        next();
      },
      toNodeHandler(auth),
    );
  app.use(express.json({ limit: '1mb' }));
  app.get('/health', (_req, res) =>
    res.json(healthSchema.parse({ status: 'ok' })),
  );
  app.get('/v1/me', requireAuth(resolveSession), (_req, res) =>
    res.json({ user: res.locals.user }),
  );
  if (auth)
    app.post(
      '/v1/admin/users/:userId/reset-link',
      requireAuth(freshSessionResolver(auth)),
      issueResetLink(env),
    );
  app.use('/v1/workspaces', requireAuth(resolveSession), workspaces);
  app.use('/v1/groups', requireAuth(resolveSession), groups);
  app.use('/v1/columns', requireAuth(resolveSession), columns);
  app.use('/v1/items', requireAuth(resolveSession), items, itemFeeds);
  app.use('/v1/comments', requireAuth(resolveSession), comments);
  app.use(
    '/v1/boards',
    requireAuth(resolveSession),
    boards,
    boardGroups,
    boardColumns,
    boardItems,
  );
  app.get('/v1/openapi.json', (_req, res) => res.json(openapi));
  app.use(() => {
    throw new AppError('NOT_FOUND', 404, 'Route not found');
  });
  app.use(errorHandler(reportError));
  return app;
}
