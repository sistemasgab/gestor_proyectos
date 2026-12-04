import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const globals = globalThis as typeof globalThis & { gabDb?: unknown };
beforeEach(() => {
  vi.resetModules();
  delete globals.gabDb;
});
afterEach(() => {
  delete globals.gabDb;
  vi.unstubAllEnvs();
});

it.each([undefined, ''])(
  'rejects an absent connection string (%s)',
  async (value) => {
    vi.stubEnv('DATABASE_URL', value);
    const { getPrismaClient } = await import('../src/index.js');
    expect(() => getPrismaClient()).toThrow('DATABASE_URL is required');
  },
);
it.each(['test', 'production'])('reuses the instance in %s', async (mode) => {
  vi.stubEnv('NODE_ENV', mode);
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/example');
  const { getPrismaClient } = await import('../src/index.js');
  const client = getPrismaClient();
  expect(getPrismaClient()).toBe(client);
  vi.resetModules();
  const reloaded = (await import('../src/index.js')).getPrismaClient();
  if (mode === 'production') expect(reloaded).not.toBe(client);
  else expect(reloaded).toBe(client);
  await Promise.all(
    [...new Set([client, reloaded])].map((instance) => instance.$disconnect()),
  );
});
