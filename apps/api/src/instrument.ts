import { readEnv } from './env.js';

export const env = readEnv(process.env);
export const sentry = env.SENTRY_DSN ? await import('@sentry/node') : undefined;
if (sentry)
  sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    tracesSampleRate: 0.1,
    integrations: [sentry.expressIntegration({ shouldHandleError: false })],
  });
