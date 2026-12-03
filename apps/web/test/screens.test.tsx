// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
let createApp: typeof import('../src/router').createApp;

const user = {
  id: 'alice',
  name: 'Alicia',
  email: 'alice@example.org',
  role: 'member',
  emailVerified: false,
};
const session = (role = 'member') =>
  http.get('*/api/auth/get-session', () =>
    HttpResponse.json({ session: { id: 'active' }, user: { ...user, role } }),
  );
const server = setupServer();
beforeAll(async () => {
  server.listen();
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
});
afterAll(() => server.close());
function open(path: string) {
  const app = createApp(createMemoryHistory({ initialEntries: [path] }));
  render(
    <QueryClientProvider client={app.client}>
      <RouterProvider router={app.router} />
    </QueryClientProvider>,
  );
  return app;
}
const fill = async (label: string, value: string) =>
  fireEvent.change(await screen.findByLabelText(label), { target: { value } });
const click = async (name: string) =>
  fireEvent.click(await screen.findByRole('button', { name }));
const signin = async () => {
  await fill('Correo electrónico', user.email);
  await fill('Contraseña', 'some-password');
  await click('Iniciar sesión');
};
it.each([401, 429, 403])(
  'explains login failure %s without identifying an account',
  async (status) => {
    server.use(
      http.post('*/api/auth/sign-in/email', () =>
        HttpResponse.json({ code: 'DENIED' }, { status }),
      ),
    );
    open('/login');
    await signin();
    expect((await screen.findByRole('alert')).textContent).toMatch(
      status === 429 ? /intentos/ : status === 403 ? /acceso/ : /credenciales/,
    );
  },
);
it('signs in to the empty home', async () => {
  server.use(
    session(),
    http.post('*/api/auth/sign-in/email', () => HttpResponse.json({ user })),
  );
  open('/login');
  await signin();
  await screen.findByText('Hola, Alicia');
  await screen.findByText('Verificar correo');
});
it('redirects signed-out visitors', async () => {
  server.use(http.get('*/api/auth/get-session', () => HttpResponse.json(null)));
  open('/settings/email');
  await screen.findByRole('heading', { name: 'Iniciar sesión' });
});
it('redirects members away from administration', async () => {
  server.use(session());
  open('/admin/users');
  await screen.findByText('Hola, Alicia');
  expect(screen.queryByText('Crear usuario')).toBeNull();
});
it.each([200, 400])('handles password redemption %s', async (status) => {
  server.use(
    http.post('*/api/auth/reset-password', () =>
      HttpResponse.json(
        status === 200 ? { status: true } : { code: 'INVALID_TOKEN' },
        { status },
      ),
    ),
  );
  open('/reset-password?token=test');
  await fill('Nueva contraseña', 'test-password-123');
  await fill('Confirmar contraseña', 'test-password-123');
  await click('Guardar contraseña');
  await screen.findByText(
    status === 200 ? /Contraseña actualizada/ : /enlace no es válido/,
  );
});
it.each(['INVALID_OTP', 'OTP_EXPIRED'])(
  'explains %s and allows resending',
  async (code) => {
    server.use(
      session(),
      http.post('*/api/auth/email-otp/send-verification-otp', () =>
        HttpResponse.json({ success: true }),
      ),
      http.post('*/api/auth/email-otp/verify-email', () =>
        HttpResponse.json({ code }, { status: 400 }),
      ),
    );
    open('/verify-email');
    await click('Enviar código');
    await fill('Código de seis dígitos', '123456');
    await click('Confirmar código');
    await screen.findByText(/código es incorrecto o ha vencido/);
    await screen.findByRole('button', { name: 'Reenviar código' });
  },
);
it('re-authenticates and retries issuance without caching the URL', async () => {
  const url = 'https://example.org/reset-password?token=private';
  let issued = 0;
  server.use(
    session('admin'),
    http.get('*/api/auth/admin/list-users', () =>
      HttpResponse.json({ users: [user], total: 1 }),
    ),
    http.post('*/api/auth/sign-in/email', () => HttpResponse.json({ user })),
    http.post('*/v1/admin/users/alice/reset-link', () =>
      ++issued === 1
        ? HttpResponse.json({ code: 'SESSION_NOT_FRESH' }, { status: 403 })
        : HttpResponse.json({ url, expiresAt: '2027-01-01T01:00:00.000Z' }),
    ),
  );
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
  const { client } = open('/admin/users');
  await click('Generar enlace para definir contraseña');
  await fill('Contraseña actual', 'some-password');
  await click('Confirmar identidad');
  await screen.findByDisplayValue(url);
  expect(JSON.stringify(client.getQueriesData({}))).not.toContain(url);
  expect(client.getMutationCache().getAll()).toHaveLength(0);
  await click('Copiar enlace');
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(url));
  await click('Cerrar');
  await waitFor(() => expect(screen.queryByDisplayValue(url)).toBeNull());
  expect(JSON.stringify(client.getQueriesData({}))).not.toContain(url);
  expect(client.getMutationCache().getAll()).toHaveLength(0);
  expect(issued).toBe(2);
});
it('redirects after a revoked session on a protected request', async () => {
  server.use(
    session('admin'),
    http.get('*/api/auth/admin/list-users', () =>
      HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 }),
    ),
  );
  open('/admin/users');
  await screen.findByRole('heading', { name: 'Iniciar sesión' });
});
it('retries an email change after confirming identity', async () => {
  const newEmail = 'new@example.org';
  let calls = 0;
  server.use(
    session(),
    http.post('*/api/auth/email-otp/request-email-change', () =>
      HttpResponse.json({ success: true }),
    ),
    http.post('*/api/auth/email-otp/change-email', async ({ request }) => {
      expect(await request.json()).toEqual({ newEmail, otp: '123456' });
      return ++calls === 1
        ? HttpResponse.json({ code: 'SESSION_NOT_FRESH' }, { status: 403 })
        : HttpResponse.json({ success: true });
    }),
    http.post('*/api/auth/sign-in/email', () => HttpResponse.json({ user })),
  );
  open('/settings/email');
  await fill('Nuevo correo electrónico', newEmail);
  await click('Enviar código');
  await fill('Código de seis dígitos', '123456');
  await click('Confirmar código');
  await fill('Contraseña actual', 'test-password');
  await click('Confirmar identidad');
  await screen.findByText('Hola, Alicia');
  expect(calls).toBe(2);
});
it.each([200, 400])(
  'shows neutral reset confirmation for response %i',
  async (status) => {
    server.use(
      http.post('*/api/auth/request-password-reset', () =>
        HttpResponse.json({}, { status }),
      ),
    );
    open('/forgot-password');
    await fill('Correo electrónico', user.email);
    await click('Solicitar enlace');
    await screen.findByText(/Si hay una cuenta asociada/);
  },
);
it('provisions with name and email only and confirms both access changes', async () => {
  let created = false,
    banned = false;
  server.use(
    session('admin'),
    http.get('*/api/auth/admin/list-users', () =>
      HttpResponse.json({
        users: created ? [{ ...user, banned }] : [],
        total: Number(created),
      }),
    ),
    http.post('*/api/auth/admin/create-user', async ({ request }) => {
      expect(await request.json()).toEqual({
        name: user.name,
        email: user.email,
      });
      created = true;
      return HttpResponse.json({ user });
    }),
    http.post('*/api/auth/admin/ban-user', () => {
      banned = true;
      return HttpResponse.json({ user });
    }),
    http.post('*/api/auth/admin/unban-user', () => {
      banned = false;
      return HttpResponse.json({ user });
    }),
  );
  open('/admin/users');
  await fill('Nombre', user.name);
  await fill('Correo electrónico', user.email);
  await click('Crear usuario');
  await click('Bloquear');
  expect(banned).toBe(false);
  await click('Confirmar');
  await click('Desbloquear');
  expect(banned).toBe(true);
  await click('Confirmar');
  await screen.findByRole('button', { name: 'Bloquear' });
  expect(banned).toBe(false);
});
