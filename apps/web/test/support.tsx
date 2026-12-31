import { afterAll, afterEach, beforeAll, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';

export let createApp: typeof import('../src/router').createApp;
export const user = {
  id: 'alice',
  name: 'Alicia',
  email: 'alice@example.org',
  role: 'member',
  emailVerified: false,
};
export const session = (role = 'member') =>
  http.get('*/api/auth/get-session', () =>
    HttpResponse.json({ session: { id: 'active' }, user: { ...user, role } }),
  );
// The signed-in shell lists the user's boards and polls the unread
// notification count on every screen: no workspaces and nothing unread unless
// a test says otherwise. Initial handlers survive resetHandlers.
export const server = setupServer(
  http.get('*/v1/workspaces', () =>
    HttpResponse.json({ items: [], nextCursor: null }),
  ),
  http.get('*/v1/notifications/unread-count', () =>
    HttpResponse.json({ count: 0 }),
  ),
);

// Registers the shared MSW and DOM lifecycle for the calling test file.
export function setupScreens() {
  beforeAll(async () => {
    // A stray request must fail here, not reach a dev server on this port: its
    // 401 would end the session of whichever test runs next.
    server.listen({ onUnhandledFrame: 'error' });
    ({ createApp } = await import('../src/router'));
    window.scrollTo = vi.fn();
    // jsdom does not implement the native dialog top layer.
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
  });
  afterEach(() => {
    cleanup();
    server.resetHandlers();
    vi.restoreAllMocks();
    // The theme lives on the root element and in storage, outside the render.
    document.documentElement.removeAttribute('data-theme');
    localStorage.clear();
  });
  afterAll(() => server.close());
}
export function open(path: string) {
  const app = createApp(createMemoryHistory({ initialEntries: [path] }));
  render(
    <QueryClientProvider client={app.client}>
      <RouterProvider router={app.router} />
    </QueryClientProvider>,
  );
  return app;
}
export const fill = async (label: string, value: string) =>
  fireEvent.change(await screen.findByLabelText(label), { target: { value } });
// Selects one of the item panel's tabs and returns its panel. The tab's name
// may carry a count after the label; the panel's name is the label alone.
export async function openTab(name: string) {
  fireEvent.click(
    await screen.findByRole('tab', { name: new RegExp('^' + name) }),
  );
  return screen.findByRole('tabpanel', { name });
}
export const click = async (name: string) =>
  fireEvent.click(await screen.findByRole('button', { name }));
