// ESM bootstrap: finish instrumentation before Node loads the Express module graph.
import { env, sentry } from './instrument.js';
const { finishShutdown } = await import('./shutdown.js');
const { createApp } = await import('./app.js');
const { createLogger } = await import('./logging.js');
const logger = createLogger(env);
const { getPrismaClient } = await import('@gab/db');
const { createAuth, sessionResolver } = await import('./auth/config.js');
const { createEmailSender } = await import('./email/index.js');
const { createFileStorage } = await import('./files/storage.js');
const db = getPrismaClient();
const emailSender = createEmailSender(env, logger);
const auth = createAuth(env, db, emailSender, logger);
const app = createApp({
  env,
  logger,
  auth,
  emailSender,
  fileStorage: createFileStorage(env),
  notificationEmails: true,
  resolveSession: sessionResolver(auth),
  reportError: sentry?.captureException,
});
// Express 5 passes bind errors (EADDRINUSE, EACCES) to this callback.
const server = app.listen(env.PORT, (error?: Error) => {
  if (error) {
    logger.fatal({ err: error, port: env.PORT }, 'API failed to start');
    process.exit(1);
  }
  logger.info({ port: env.PORT }, 'API listening');
});
// Sentry must finish inside the overall forced-exit deadline.
const SHUTDOWN_DEADLINE_MS = 10_000,
  SENTRY_FLUSH_MS = 2_000;
let draining = false;
function shutdown() {
  if (draining) return;
  draining = true;
  const deadline = setTimeout(() => process.exit(1), SHUTDOWN_DEADLINE_MS);
  server.close(async (error) => {
    let exitCode = 1;
    try {
      exitCode = await finishShutdown({
        closeError: error,
        disconnect: () => db.$disconnect(),
        flush: () => sentry?.close(SENTRY_FLUSH_MS),
        drainEmail: auth.drainEmail,
        log: (step, err) =>
          logger.error({ step, err }, 'API shutdown step failed'),
      });
    } finally {
      clearTimeout(deadline);
      process.exitCode = exitCode;
    }
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
