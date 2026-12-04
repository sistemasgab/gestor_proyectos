interface ShutdownSteps {
  closeError?: Error | undefined;
  disconnect(): Promise<void>;
  flush(): PromiseLike<boolean> | undefined;
  drainEmail(): Promise<unknown>;
  log(step: string, error?: unknown): void;
}

export async function finishShutdown({
  closeError,
  disconnect,
  flush,
  drainEmail,
  log,
}: ShutdownSteps) {
  const [database, sentry, email] = await Promise.allSettled([
    Promise.resolve().then(disconnect),
    Promise.resolve().then(flush),
    Promise.resolve().then(drainEmail),
  ]);
  let exitCode = 0;
  function failed(step: string, error?: unknown) {
    exitCode = 1;
    log(step, error);
  }
  if (closeError) failed('HTTP close', closeError);
  if (database.status === 'rejected')
    failed('database disconnect', database.reason);
  if (sentry.status === 'rejected') failed('Sentry flush', sentry.reason);
  else if (sentry.value === false) failed('Sentry flush');
  if (email.status === 'rejected') failed('email drain', email.reason);
  return exitCode;
}
