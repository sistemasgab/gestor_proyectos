import { defineConfig, devices } from '@playwright/test';

// Local-only E2E against the docker compose services (Postgres, Mailpit,
// SeaweedFS). Not wired into CI. Always 127.0.0.1, never localhost.
const root = new URL('..', import.meta.url).pathname;

export default defineConfig({
  testDir: './tests',
  globalSetup: './tests/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  // Reuses servers that are already running; otherwise starts them. The API
  // reads apps/api/.env; the raised sign-in rate limit only applies when
  // Playwright starts it.
  webServer: [
    {
      command:
        'pnpm --filter @gab/api exec tsx --env-file-if-exists=.env src/server.ts',
      cwd: root,
      url: 'http://127.0.0.1:4000/health',
      env: { AUTH_RATE_LIMIT_MAX: '99' },
      reuseExistingServer: true,
      timeout: 60_000,
    },
    {
      command: 'pnpm --filter @gab/web exec vite --port 5173 --strictPort',
      cwd: root,
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: true,
      timeout: 60_000,
    },
  ],
});
