import { describe, expect, it } from 'vitest';
import { DEFAULT_SEED_PASSWORD, seedConfig } from '../src/seed/guard.js';

const local = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://gab:gab@127.0.0.1:55433/gab',
};
const remote = {
  ...local,
  DATABASE_URL: 'postgresql://gab:secret@db.example.test:5432/gab',
};

describe('seedConfig', () => {
  it('accepts a loopback database with the local defaults', () => {
    expect(seedConfig(local)).toEqual({
      adminEmail: 'laura.mendez@example.test',
      memberEmail: 'carlos.ruiz@example.test',
      recoveryEmail: 'soporte@example.test',
      password: DEFAULT_SEED_PASSWORD,
    });
    expect(seedConfig({ ...local, NODE_ENV: 'test' }).password).toBe(
      DEFAULT_SEED_PASSWORD,
    );
  });

  it('refuses an unset NODE_ENV with a clear message', () => {
    expect(() => seedConfig({ DATABASE_URL: local.DATABASE_URL })).toThrow(
      'Set NODE_ENV=development',
    );
  });

  it('refuses production', () => {
    expect(() => seedConfig({ ...local, NODE_ENV: 'production' })).toThrow(
      'local-only',
    );
  });

  it('reports a missing or invalid DATABASE_URL on its own', () => {
    expect(() => seedConfig({ NODE_ENV: 'development' })).toThrow(
      'DATABASE_URL is required',
    );
    expect(() =>
      seedConfig({ NODE_ENV: 'development', DATABASE_URL: 'not a url' }),
    ).toThrow('DATABASE_URL is not a valid URL');
  });

  it('refuses a non-loopback database unless forced', () => {
    expect(() => seedConfig(remote)).toThrow('outside 127.0.0.1');
    expect(() =>
      seedConfig({
        ...remote,
        DATABASE_URL: 'postgresql://gab:gab@localhost:55433/gab',
      }),
    ).toThrow('outside 127.0.0.1');
  });

  it('requires an explicit non-default password for a forced remote database', () => {
    const forced = { ...remote, SEED_ALLOW_REMOTE_DB: 'true' };
    expect(() => seedConfig(forced)).toThrow('explicit SEED_PASSWORD');
    expect(() =>
      seedConfig({ ...forced, SEED_PASSWORD: DEFAULT_SEED_PASSWORD }),
    ).toThrow('explicit SEED_PASSWORD');
    expect(
      seedConfig({ ...forced, SEED_PASSWORD: 'a-long-remote-password' })
        .password,
    ).toBe('a-long-remote-password');
  });

  it('rejects invalid seed emails and short passwords', () => {
    expect(() => seedConfig({ ...local, SEED_ADMIN_EMAIL: 'nope' })).toThrow(
      'SEED_',
    );
    expect(() => seedConfig({ ...local, SEED_PASSWORD: 'short' })).toThrow(
      'SEED_',
    );
  });
});
