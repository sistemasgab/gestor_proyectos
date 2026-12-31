import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { demoUrl } from '../scripts/deploy-demo.js';

const pooler =
  'postgresql://postgres.abcdefghijklmnopqrst:s3cret@aws-0-us-west-1.pooler.supabase.com:5432/postgres';
const direct =
  'postgresql://postgres:s3cret@db.abcdefghijklmnopqrst.supabase.co:5432/postgres';

it.each([pooler, direct])('verifies the certificate and host', (url) => {
  const { searchParams, port } = new URL(demoUrl(url, '/ca file.crt'));
  expect(port).toBe('5432');
  expect(Object.fromEntries(searchParams)).toEqual({
    sslmode: 'require',
    sslaccept: 'strict',
    sslcert: '/ca file.crt',
  });
});

it('accepts a real password with a bracket', () => {
  const url = demoUrl(pooler.replace('s3cret', 'a%5Bb'), '/ca');
  expect(new URL(url).password).toBe('a%5Bb');
});

it('runs through a symlinked checkout instead of exiting silently', () => {
  const dir = mkdtempSync(join(tmpdir(), 'deploy-demo-'));
  try {
    // A copy without its env files: it must reach main() and refuse.
    mkdirSync(join(dir, 'real/scripts'), { recursive: true });
    writeFileSync(join(dir, 'real/package.json'), '{"type":"module"}');
    copyFileSync(
      new URL('../scripts/deploy-demo.ts', import.meta.url),
      join(dir, 'real/scripts/deploy-demo.ts'),
    );
    symlinkSync(join(dir, 'real'), join(dir, 'link'));
    const run = spawnSync(
      process.execPath,
      [join(dir, 'link/scripts/deploy-demo.ts')],
      { encoding: 'utf8' },
    );
    expect(run.stderr).toContain('Missing file');
    expect(run.status).toBe(1);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

it('replaces weaker TLS options from the file', () => {
  const url = new URL(
    demoUrl(pooler + '?sslmode=disable&sslaccept=accept_invalid_certs', '/ca'),
  );
  expect(url.searchParams.getAll('sslmode')).toEqual(['require']);
  expect(url.searchParams.getAll('sslaccept')).toEqual(['strict']);
});

it.each([
  ['a missing URL', undefined, /DIRECT_URL is missing/],
  ['an invalid URL', 'postgres s3cret', /not a valid/],
  ['another protocol', pooler.replace('postgresql', 'https'), /not a valid/],
  [
    'the password placeholder',
    pooler.replace('s3cret', '[YOUR-PASSWORD]'),
    /password/,
  ],
  ['no password', pooler.replace(':s3cret', ''), /password/],
  [
    'the local database',
    'postgresql://gab:s3cret@127.0.0.1:55433/gab',
    /Supabase/,
  ],
  ['a lookalike host', pooler.replace('.com', '.com.example.org'), /Supabase/],
  ['the transaction pooler', pooler.replace('5432', '6543'), /5432/],
])('refuses %s without printing the password', (_name, url, message) => {
  let error: unknown;
  try {
    demoUrl(url, '/ca');
  } catch (e) {
    error = e;
  }
  expect(String(error)).toMatch(message);
  expect(String(error)).not.toContain('s3cret');
});
