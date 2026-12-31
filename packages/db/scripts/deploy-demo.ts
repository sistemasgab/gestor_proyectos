import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const HOST =
  /^(aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com|db\.[a-z0-9]+\.supabase\.co)$/;

// Returns the migration URL with TLS verification forced on. Prisma's engine
// ignores sslmode=verify-full and sslrootcert: only sslaccept=strict rejects a
// wrong certificate or host. Errors never include the URL, it has a password.
export function demoUrl(value: string | undefined, caPath: string): string {
  if (!value) throw Error('DIRECT_URL is missing in packages/db/.env.demo');
  const url = URL.parse(value);
  if (!url || !/^postgres(ql)?:$/.test(url.protocol))
    throw Error('DIRECT_URL is not a valid postgresql:// URL');
  // Supabase copies the URL with a [YOUR-PASSWORD] placeholder.
  if (!url.password || /^(\[|%5B).*(\]|%5D)$/i.test(url.password))
    throw Error('Put the real database password in DIRECT_URL');
  if (!HOST.test(url.hostname))
    throw Error('DIRECT_URL must point to a Supabase database host');
  if (url.port !== '5432')
    throw Error('Use the Session pooler (port 5432) to run migrations');
  url.searchParams.set('sslmode', 'require');
  url.searchParams.set('sslaccept', 'strict');
  url.searchParams.set('sslcert', caPath);
  return url.href;
}

function main() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const envPath = root + '.env.demo';
  const caPath = root + '.env.demo.ca.crt';
  for (const path of [envPath, caPath])
    if (!existsSync(path)) throw Error('Missing file: ' + path);
  // Only the file counts, so an exported DIRECT_URL cannot change the target.
  const { DIRECT_URL } = parseEnv(readFileSync(envPath, 'utf8'));
  const url = demoUrl(DIRECT_URL, caPath);
  const { hostname, username } = new URL(url);
  console.info(`Applying migrations to ${username} at ${hostname}`);
  const { status, error } = spawnSync('prisma', ['migrate', 'deploy'], {
    cwd: root,
    env: { ...process.env, DIRECT_URL: url },
    stdio: 'inherit',
  });
  if (error) throw error;
  process.exitCode = status ?? 1;
}

// import.meta.url has symlinks resolved; argv does not.
if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
)
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Migration failed');
    process.exitCode = 1;
  }
