import { execFileSync } from 'node:child_process';

// The demo seed is idempotent, so every run can make sure it is in place.
export default function globalSetup() {
  execFileSync('pnpm', ['--filter', '@gab/api', 'seed:demo'], {
    cwd: new URL('../..', import.meta.url).pathname,
    stdio: 'inherit',
  });
}
