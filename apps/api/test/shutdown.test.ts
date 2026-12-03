import { expect, it, vi } from 'vitest';
import { finishShutdown } from '../src/shutdown.js';

it.each([
  'database disconnect',
  'Sentry flush rejection',
  'Sentry flush timeout',
])('logs %s before returning a failing exit code', async (failure) => {
  const error = new Error('cleanup failed');
  const log = vi.fn();
  const status = await finishShutdown({
    disconnect: async () => {
      if (failure === 'database disconnect') throw error;
    },
    flush: async () => {
      if (failure === 'Sentry flush rejection') throw error;
      return failure !== 'Sentry flush timeout';
    },
    drainEmail: async () => {},
    log,
  });
  expect(status).toBe(1);
  expect(log.mock.calls.map(([step]) => step)).toEqual([
    failure === 'database disconnect' ? 'database disconnect' : 'Sentry flush',
  ]);
});
