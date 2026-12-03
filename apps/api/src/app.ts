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
}: Dependencies) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(
    requestLogger(logger),
    helmet(),
    cors({ origin: env.TRUSTED_ORIGINS, credentials: true }),
  );
  // T6: mount the Better Auth handler at /api/auth/* here, before JSON consumes its stream.
  app.use(express.json({ limit: '1mb' }));
  app.get('/health', (_req, res) =>
    res.json(healthSchema.parse({ status: 'ok' })),
  );
  app.get('/v1/me', requireAuth(resolveSession), (_req, res) =>
    res.json({ user: res.locals.user }),
  );
  app.get('/v1/openapi.json', (_req, res) => res.json(openapi));
  app.use(() => {
    throw new AppError('NOT_FOUND', 404, 'Route not found');
  });
  app.use(errorHandler(reportError));
  return app;
}
