// ESM bootstrap: finish instrumentation before Node loads the Express module graph.
import { env, sentry } from './instrument.js';
const { createApp } = await import('./app.js');
const { createLogger } = await import('./logging.js');
const logger = createLogger(env);
const { getPrismaClient } = await import('@gab/db');
const { createAuth, sessionResolver } = await import('./auth/config.js');
const { createEmailSender } = await import('./email/index.js');
const db = getPrismaClient();
const auth = createAuth(env, db, createEmailSender(env, logger), logger);
const app = createApp({
  env,
  logger,
  auth,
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
    let failed = true;
    try {
      const results = await Promise.allSettled([
        db.$disconnect(),
        sentry?.close(SENTRY_FLUSH_MS),
        auth.drainEmail(),
      ]);
      failed =
        Boolean(error) ||
        results.some(
          (result) => result.status === 'rejected' || result.value === false,
        );
    } finally {
      clearTimeout(deadline);
      process.exitCode = failed ? 1 : 0;
    }
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
