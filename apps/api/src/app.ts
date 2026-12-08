import {
  notificationDelivery,
  type ScheduleNotifications,
} from './notifications/create.js';
import { notifications, preferences } from './notifications/routes.js';
import type { EmailSender } from './email/port.js';
import {
  comments,
  itemFeeds,
  createComment,
  deleteComment,
} from './comments/routes.js';
import { discardObjects, fileRoutes } from './files/routes.js';
import type { FileStorage } from './files/storage.js';
import { boardItems, items, itemValues } from './items/routes.js';
import { boardColumns, columns } from './columns/routes.js';
import { boardGroups, groups } from './groups/routes.js';
import { workspaces } from './workspaces/routes.js';
import { REPLAYED_HEADER } from './idempotency/index.js';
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
  emailSender: EmailSender;
  // Optional: without it, file routes that need storage answer 503.
  fileStorage?: FileStorage;
  auth?: Auth;
  env: Env;
  logger: Logger;
  resolveSession: SessionResolver;
  /**
   * Sends notification emails linking to the web item page. Off by default so
   * callers opt in (the server does); in-app notifications are created either way.
   */
  notificationEmails?: boolean;
  reportError?: (error: unknown) => void;
}
export function createApp({
  env,
  logger,
  emailSender,
  fileStorage,
  resolveSession,
  reportError,
  auth,
  notificationEmails = false,
}: Dependencies) {
  const schedule: ScheduleNotifications = notificationEmails
    ? notificationDelivery(emailSender, env.WEB_URL, logger)
    : () => {};
  const discard = discardObjects(fileStorage, logger);
  const fileRouters = fileRoutes(fileStorage, discard);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.NODE_ENV === 'production' ? 1 : false);
  app.use(
    requestLogger(logger),
    helmet(),
    cors({
      origin: env.TRUSTED_ORIGINS,
      credentials: true,
      exposedHeaders: [REPLAYED_HEADER],
    }),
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
  app.use(
    '/v1/items',
    requireAuth(resolveSession),
    items,
    itemFeeds,
    itemValues(schedule),
    createComment(schedule),
    fileRouters.itemFiles,
  );
  app.use('/v1/files', requireAuth(resolveSession), fileRouters.files);
  app.use('/v1/notifications', requireAuth(resolveSession), notifications);
  app.use('/v1/me/preferences', requireAuth(resolveSession), preferences);
  app.use(
    '/v1/comments',
    requireAuth(resolveSession),
    comments,
    deleteComment(discard),
    fileRouters.commentFiles,
  );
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
