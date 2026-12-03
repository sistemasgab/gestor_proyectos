import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { createApp } from './router';
import './styles.css';
if (import.meta.env.VITE_SENTRY_DSN) {
  const { init } = await import('@sentry/react');
  // Auth URLs can contain reset tokens. Send only a bounded diagnostic event.
  init({
    dsn: import.meta.env.VITE_SENTRY_DSN,
    maxBreadcrumbs: 0,
    beforeSend: (event) => ({
      type: event.type,
      event_id: event.event_id,
      timestamp: event.timestamp,
      level: 'error',
      message: 'Web application error',
    }),
  });
}
const { router, client } = createApp();
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}>
    <RouterProvider router={router} />
  </QueryClientProvider>,
);
