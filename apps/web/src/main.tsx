import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { createApp } from './router';
import { startTelemetry, reportError } from './telemetry';
import './styles.css';
const { router, client } = createApp();
const dsn = import.meta.env.VITE_SENTRY_DSN;
createRoot(
  document.getElementById('root')!,
  dsn
    ? {
        onUncaughtError: reportError,
        onRecoverableError: reportError,
      }
    : undefined,
).render(
  <QueryClientProvider client={client}>
    <RouterProvider router={router} />
  </QueryClientProvider>,
);
startTelemetry(dsn);
