// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { board, boardHandlers, ids, page, workspace } from './board-fixtures';
import { click, open, server, session, setupScreens, user } from './support';

setupScreens();

const sidebar = () =>
  screen.findByRole('navigation', { name: 'Navegación principal' });
const boards = () =>
  server.use(
    http.get('*/v1/workspaces', () =>
      page([workspace(ids.workspace, 'Grupo GAB')]),
    ),
    http.get('*/v1/boards', () =>
      page([
        board(ids.board, 'Departamento de sistemas'),
        board(ids.otherBoard, 'Implementación Odoo 17'),
        {
          ...board(ids.done, 'Tablero archivado'),
          archivedAt: '2026-12-02T10:00:00.000Z',
        },
      ]),
    ),
  );

it('lists the boards the user can see as sidebar links', async () => {
  server.use(session());
  boards();
  open('/settings/email');
  const nav = within(await sidebar());
  const link = await nav.findByRole('link', {
    name: 'Departamento de sistemas',
  });
  expect(link.getAttribute('href')).toBe('/boards/' + ids.board);
  expect(
    nav
      .getByRole('link', { name: 'Implementación Odoo 17' })
      .getAttribute('href'),
  ).toBe('/boards/' + ids.otherBoard);
  nav.getByText('Grupo GAB');
  nav.getByText('Tableros');
  expect(nav.queryByRole('link', { name: 'Tablero archivado' })).toBeNull();
});

it('hides the users entry from members', async () => {
  server.use(session());
  boards();
  open('/');
  const nav = within(await sidebar());
  nav.getByRole('link', { name: 'Inicio' });
  expect(nav.queryByRole('link', { name: 'Usuarios' })).toBeNull();
});

it('shows the users entry to administrators and marks it as current', async () => {
  server.use(
    session('admin'),
    http.get('*/api/auth/admin/list-users', () =>
      HttpResponse.json({ users: [user], total: 1 }),
    ),
  );
  boards();
  open('/admin/users');
  const nav = within(await sidebar());
  const users = nav.getByRole('link', { name: 'Usuarios' });
  expect(users.getAttribute('href')).toBe('/admin/users');
  await waitFor(() => expect(users.getAttribute('aria-current')).toBe('page'));
  expect(
    nav.getByRole('link', { name: 'Inicio' }).getAttribute('aria-current'),
  ).toBeNull();
});

it('marks only the home entry as current on the home screen', async () => {
  server.use(session());
  boards();
  open('/');
  const nav = within(await sidebar());
  const home = nav.getByRole('link', { name: 'Inicio' });
  await waitFor(() => expect(home.getAttribute('aria-current')).toBe('page'));
  const link = await nav.findByRole('link', {
    name: 'Departamento de sistemas',
  });
  expect(link.getAttribute('aria-current')).toBeNull();
});

it('marks the open board as current, also with an item open', async () => {
  boardHandlers();
  boards();
  open('/boards/' + ids.board);
  const nav = within(await sidebar());
  const link = await nav.findByRole('link', {
    name: 'Departamento de sistemas',
  });
  await waitFor(() => expect(link.getAttribute('aria-current')).toBe('page'));
  expect(
    nav
      .getByRole('link', { name: 'Implementación Odoo 17' })
      .getAttribute('aria-current'),
  ).toBeNull();
  expect(
    nav.getByRole('link', { name: 'Inicio' }).getAttribute('aria-current'),
  ).toBeNull();
});

it('reaches the email settings and sign-out from the user menu', async () => {
  let signedOut = false;
  server.use(
    http.get('*/api/auth/get-session', () =>
      signedOut
        ? HttpResponse.json(null)
        : HttpResponse.json({ session: { id: 'active' }, user }),
    ),
    http.post('*/api/auth/sign-out', () => {
      signedOut = true;
      return HttpResponse.json({ success: true });
    }),
  );
  boards();
  open('/');
  const toggle = await screen.findByRole('button', {
    name: 'Menú de la cuenta',
  });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(toggle.textContent).toBe('A');
  expect(screen.queryByRole('link', { name: 'Mi correo' })).toBeNull();
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(
    screen.getByRole('link', { name: 'Mi correo' }).getAttribute('href'),
  ).toBe('/settings/email');
  fireEvent.keyDown(toggle, { key: 'Escape' });
  expect(screen.queryByRole('link', { name: 'Mi correo' })).toBeNull();
  fireEvent.click(toggle);
  await click('Cerrar sesión');
  await screen.findByRole('heading', { name: 'Iniciar sesión' });
  expect(signedOut).toBe(true);
});

it('toggles the sidebar from the top bar for narrow viewports', async () => {
  server.use(session());
  boards();
  open('/');
  const toggle = await screen.findByRole('button', {
    name: 'Menú de navegación',
  });
  const nav = await sidebar();
  expect(toggle.getAttribute('aria-controls')).toBe(nav.id);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(
    await within(nav).findByRole('link', { name: 'Departamento de sistemas' }),
  );
  await waitFor(() =>
    expect(toggle.getAttribute('aria-expanded')).toBe('false'),
  );
});

it('keeps the sign-in screens outside the shell', async () => {
  open('/login');
  await screen.findByRole('heading', { name: 'Iniciar sesión' });
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Menú de la cuenta' }),
  ).toBeNull();
});
