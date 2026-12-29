// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { createMemoryHistory } from '@tanstack/react-router';
import { http, HttpResponse } from 'msw';
import {
  click,
  createApp,
  fill,
  open,
  server,
  session,
  setupScreens,
  user,
} from './support';

setupScreens();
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
it.each([
  '//evil.example',
  'https://evil.example',
  '/\\evil.example',
  'boards',
])('ignores an unsafe destination after signing in: %s', async (target) => {
  let signedIn = false;
  server.use(
    http.get('*/api/auth/get-session', () =>
      signedIn
        ? HttpResponse.json({ session: { id: 'active' }, user })
        : HttpResponse.json(null),
    ),
    http.post('*/api/auth/sign-in/email', () => {
      signedIn = true;
      return HttpResponse.json({ user });
    }),
  );
  const app = open('/login?redirect=' + encodeURIComponent(target));
  await signin();
  await screen.findByText('Hola, Alicia');
  expect(app.router.state.location.href).toBe('/');
});
it('redirects members away from administration', async () => {
  server.use(session());
  open('/admin/users');
  await screen.findByText('Hola, Alicia');
  expect(screen.queryByText('Crear usuario')).toBeNull();
});
it.each([200, 400])('handles password redemption %s', async (status) => {
  const bodies: unknown[] = [];
  server.use(
    http.post('*/api/auth/reset-password', async ({ request }) => {
      bodies.push(await request.json());
      return HttpResponse.json(
        status === 200 ? { status: true } : { code: 'INVALID_TOKEN' },
        { status },
      );
    }),
  );
  open('/reset-password?token=test');
  await fill('Nueva contraseña', 'test-password-123');
  await fill('Confirmar contraseña', 'test-password-123');
  await click('Guardar contraseña');
  await screen.findByText(
    status === 200 ? /Contraseña actualizada/ : /enlace no es válido/,
  );
  expect(bodies).toEqual([{ token: 'test', newPassword: 'test-password-123' }]);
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
  const dialog = within(
    screen.getByRole('dialog', { name: 'Enlace para definir contraseña' }),
  );
  expect(
    (dialog.getByLabelText('Enlace de un solo uso') as HTMLInputElement).value,
  ).toBe(url);
  dialog.getByText(/^Vence: /);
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
it('dispatches session-ended once and redirects for a protected 401', async () => {
  const dispatch = vi.spyOn(window, 'dispatchEvent');
  server.use(
    session('admin'),
    http.get('*/api/auth/admin/list-users', () =>
      HttpResponse.json({ code: 'UNAUTHORIZED' }, { status: 401 }),
    ),
  );
  open('/admin/users');
  await screen.findByRole('heading', { name: 'Iniciar sesión' });
  expect(
    dispatch.mock.calls.filter(([e]) => e.type === 'session-ended'),
  ).toHaveLength(1);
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
it.each([200, 400, 429, 500])(
  'shows neutral reset confirmation only on success: %i',
  async (status) => {
    server.use(
      http.post('*/api/auth/request-password-reset', () =>
        HttpResponse.json({}, { status }),
      ),
    );
    open('/forgot-password');
    await fill('Correo electrónico', user.email);
    await click('Solicitar enlace');
    if (status === 200) await screen.findByText(/Si hay una cuenta asociada/);
    else {
      expect((await screen.findByRole('alert')).textContent).toMatch(
        status === 429 ? /Demasiados intentos/ : /No se pudo completar/,
      );
      expect(screen.queryByText(/Si hay una cuenta asociada/)).toBeNull();
    }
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
it('tabulates the directory with role, verification and status in text', async () => {
  const people = [
    user,
    {
      id: 'bruno',
      name: 'Bruno Díaz',
      email: 'bruno@example.org',
      role: 'admin',
      emailVerified: true,
      banned: true,
    },
  ];
  const offsets: (string | null)[] = [];
  server.use(
    session('admin'),
    http.get('*/api/auth/admin/list-users', ({ request }) => {
      offsets.push(new URL(request.url).searchParams.get('offset'));
      return HttpResponse.json({ users: people, total: 27 });
    }),
  );
  open('/admin/users');
  const table = await screen.findByRole('table', { name: 'Directorio' });
  expect(
    within(table)
      .getAllByRole('columnheader')
      .map((header) => header.textContent),
  ).toEqual(['Persona', 'Rol', 'Correo', 'Estado', 'Acciones']);
  const cells = (name: string) =>
    within(within(table).getByText(name).closest('tr')!)
      .getAllByRole('cell')
      .map((cell) => cell.textContent);
  expect(cells('Alicia').slice(0, 4)).toEqual([
    'Aliciaalice@example.org',
    'Miembro',
    'Sin verificar',
    'Activo',
  ]);
  expect(cells('Bruno Díaz').slice(0, 4)).toEqual([
    'Bruno Díazbruno@example.org',
    'Administrador',
    'Verificado',
    'Bloqueado',
  ]);
  const blocked = within(within(table).getByText('Bruno Díaz').closest('tr')!);
  blocked.getByRole('button', { name: 'Desbloquear' });
  expect(
    blocked
      .getByRole('button', { name: 'Generar enlace para definir contraseña' })
      .hasAttribute('disabled'),
  ).toBe(true);
  await screen.findByText('Mostrando 1–2 de 27');
  expect(screen.queryByRole('button', { name: 'Anterior' })).toBeNull();
  await click('Siguiente');
  await screen.findByText('Mostrando 26–27 de 27');
  await screen.findByRole('button', { name: 'Anterior' });
  expect(screen.queryByRole('button', { name: 'Siguiente' })).toBeNull();
  expect(offsets).toEqual(['0', '25']);
});
it.each([
  ['/settings/email', 'Verificar correo', '/verify-email'],
  ['/verify-email', 'Cambiar correo electrónico', '/settings/email'],
])(
  'shows the current email and its state on %s',
  async (path, link, target) => {
    server.use(session());
    open(path);
    const main = within(await screen.findByRole('main'));
    await main.findByRole('heading', { level: 1, name: 'Mi correo' });
    main.getByText(user.email);
    main.getByText('Sin verificar');
    expect(main.getByRole('link', { name: link }).getAttribute('href')).toBe(
      target,
    );
  },
);

it.each([
  ['short', 'short', 'Nueva contraseña'],
  ['test-password-123', 'different-password', 'Confirmar contraseña'],
])('blocks invalid password pair (%s)', async (password, confirm, invalid) => {
  const submit = vi.fn(() => HttpResponse.json({}));
  server.use(http.post('*/api/auth/reset-password', submit));
  open('/reset-password?token=test');
  await fill('Nueva contraseña', password);
  await fill('Confirmar contraseña', confirm);
  await click('Guardar contraseña');
  await waitFor(() =>
    expect(screen.getByLabelText(invalid).getAttribute('aria-invalid')).toBe(
      'true',
    ),
  );
  expect(submit).not.toHaveBeenCalled();
});
it('blocks a malformed OTP', async () => {
  const verify = vi.fn(() => HttpResponse.json({}));
  server.use(
    session(),
    http.post('*/api/auth/email-otp/send-verification-otp', () =>
      HttpResponse.json({ success: true }),
    ),
    http.post('*/api/auth/email-otp/verify-email', verify),
  );
  open('/verify-email');
  await click('Enviar código');
  await fill('Código de seis dígitos', '12345x');
  await click('Confirmar código');
  await screen.findByText('Introduzca seis dígitos.');
  expect(verify).not.toHaveBeenCalled();
});
it('shows the rate limit for an HTML reset-link response', async () => {
  server.use(
    session('admin'),
    http.get('*/api/auth/admin/list-users', () =>
      HttpResponse.json({ users: [user], total: 1 }),
    ),
    http.post('*/v1/admin/users/alice/reset-link', () =>
      HttpResponse.html('<h1>Too many requests</h1>', { status: 429 }),
    ),
  );
  open('/admin/users');
  await click('Generar enlace para definir contraseña');
  expect((await screen.findByRole('alert')).textContent).toMatch(
    /Demasiados intentos/,
  );
});
it('does not re-dispatch a protected failure when the query cache observes it', async () => {
  const { unwrap } = await import('../src/api');
  const { client } = createApp(createMemoryHistory({ initialEntries: ['/'] }));
  const dispatch = vi.spyOn(window, 'dispatchEvent');
  await expect(
    client.fetchQuery({
      queryKey: ['protected'],
      queryFn: () =>
        unwrap(Promise.resolve({ data: null, error: { status: 401 } })),
    }),
  ).rejects.toMatchObject({ status: 401 });
  expect(
    dispatch.mock.calls.filter(([event]) => event.type === 'session-ended'),
  ).toHaveLength(1);
});

it('reports a protected route load error without exposing it in the fallback', async () => {
  const captureException = vi.fn();
  vi.doMock('@sentry/react', () => ({ init: vi.fn(), captureException }));
  try {
    const { startTelemetry } = await import('../src/telemetry');
    startTelemetry('https://public@example.org/1');
    server.use(
      http.get('*/api/auth/get-session', () =>
        HttpResponse.json({ code: 'INTERNAL' }, { status: 500 }),
      ),
    );
    open('/');
    await screen.findByRole('heading', { name: 'No se pudo cargar la página' });
    await waitFor(() =>
      expect(captureException).toHaveBeenCalledWith(
        expect.objectContaining({ status: 500 }),
      ),
    );
  } finally {
    vi.doUnmock('@sentry/react');
  }
});
