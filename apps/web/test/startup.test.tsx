// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';

it('renders the login screen when the telemetry chunk cannot load', async () => {
  const load = vi.fn(() => {
    throw new Error('Chunk unavailable');
  });
  vi.doMock('@sentry/react', load);
  vi.stubEnv('VITE_SENTRY_DSN', 'https://public@example.org/1');
  document.body.innerHTML = '<div id="root"></div>';
  window.history.replaceState({}, '', '/login');
  window.scrollTo = vi.fn();
  try {
    await import('../src/main');
    await screen.findByRole('heading', { name: 'Iniciar sesión' });
    expect(load).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllEnvs();
    vi.doUnmock('@sentry/react');
  }
});
