// ESM bootstrap: finish instrumentation before Node loads the Express module graph.
import { env, sentry } from './instrument.js';
const { createApp } = await import('./app.js');
const { createLogger } = await import('./logging.js');
const logger = createLogger(env);
const app = createApp({
  env,
  logger,
  resolveSession: async () => null,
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
let draining = false;
function shutdown() {
  if (draining) return;
  draining = true;
  const deadline = setTimeout(() => process.exit(1), 10000).unref();
  server.close(async (error) => {
    if (sentry) await sentry.close(2000);
    clearTimeout(deadline);
    process.exitCode = error ? 1 : 0;
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
