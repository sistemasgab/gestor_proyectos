// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { open, server, session, setupScreens } from './support';
import {
  at,
  ids,
  owner,
  page,
  task,
  taskHandlers,
  uuid,
} from './board-fixtures';

setupScreens();

const notification = (
  n: number,
  type: 'assigned' | 'commented',
  itemName: string,
  readAt: string | null = null,
) => ({
  id: uuid(900 + n),
  type,
  actorId: owner,
  itemId: task,
  commentId: type === 'commented' ? uuid(950 + n) : null,
  boardId: ids.board,
  itemName,
  readAt,
  createdAt: at,
});
type Row = ReturnType<typeof notification>;

// The notification endpoints over mutable state. Lists answer with every
// matching row unless `pages` maps a cursor (or "first") to a page.
function handlers(
  initial: Row[],
  {
    pages = undefined as
      Record<string, { items: Row[]; next: string | null }> | undefined,
    listStatus = 0,
  } = {},
) {
  const state = { rows: initial };
  const writes: { method: string; path: string; body: unknown }[] = [];
  const lists: URLSearchParams[] = [];
  const unread = () => state.rows.filter((row) => !row.readAt);
  server.use(
    http.get('*/v1/notifications/unread-count', () =>
      HttpResponse.json({ count: unread().length }),
    ),
    http.get('*/v1/notifications', ({ request }) => {
      const query = new URL(request.url).searchParams;
      lists.push(query);
      if (listStatus)
        return HttpResponse.json({ code: 'BOOM' }, { status: listStatus });
      if (pages) {
        const entry = pages[query.get('cursor') ?? 'first'];
        return page(entry.items, entry.next);
      }
      return page(query.get('unread') === 'true' ? unread() : state.rows);
    }),
    http.post('*/v1/notifications/read-all', ({ request }) => {
      writes.push({
        method: 'post',
        path: new URL(request.url).pathname,
        body: null,
      });
      state.rows = state.rows.map((row) => ({
        ...row,
        readAt: row.readAt ?? at,
      }));
      return new HttpResponse(null, { status: 204 });
    }),
    http.patch('*/v1/notifications/:id', async ({ request, params }) => {
      const body = (await request.json()) as { read: boolean };
      writes.push({
        method: 'patch',
        path: new URL(request.url).pathname,
        body,
      });
      state.rows = state.rows.map((row) =>
        row.id === params.id ? { ...row, readAt: body.read ? at : null } : row,
      );
      return HttpResponse.json(state.rows.find((row) => row.id === params.id));
    }),
  );
  return { state, writes, lists };
}

const bell = (name: RegExp | string = /^Notificaciones/) =>
  screen.findByRole('button', { name });
async function openPanel() {
  fireEvent.click(await bell());
  return screen.findByRole('dialog', { name: 'Notificaciones' });
}

it('shows the unread count on the bell and in its name', async () => {
  server.use(session());
  handlers([
    notification(1, 'assigned', 'Migrar facturas'),
    notification(2, 'commented', 'Revisar inventario'),
    notification(3, 'assigned', 'Cerrar mes', at),
  ]);
  open('/');
  const button = await bell('Notificaciones, 2 sin leer');
  expect(button.querySelector('.notification-badge')?.textContent).toBe('2');
});

it('hides the badge when nothing is unread', async () => {
  server.use(session());
  open('/');
  const button = await bell('Notificaciones');
  expect(button.querySelector('.notification-badge')).toBeNull();
});

it('caps the badge at 99+', async () => {
  server.use(
    session(),
    http.get('*/v1/notifications/unread-count', () =>
      HttpResponse.json({ count: 150 }),
    ),
  );
  open('/');
  const button = await bell('Notificaciones, 150 sin leer');
  expect(button.querySelector('.notification-badge')?.textContent).toBe('99+');
});

it('opens from the keyboard, closes with Escape and returns focus to the bell', async () => {
  server.use(session());
  handlers([notification(1, 'assigned', 'Migrar facturas')]);
  open('/');
  const button = await bell('Notificaciones, 1 sin leer');
  expect(button.getAttribute('aria-expanded')).toBe('false');
  button.focus();
  await userEvent.keyboard('{Enter}');
  const panel = await screen.findByRole('dialog', { name: 'Notificaciones' });
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(panel.contains(document.activeElement)).toBe(true);
  await userEvent.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(button);
});

it('closes on a press outside the panel', async () => {
  server.use(session());
  handlers([]);
  open('/');
  await openPanel();
  fireEvent.pointerDown(document.body);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('lists each notification with a sentence for its type and its read state', async () => {
  server.use(session());
  handlers([
    notification(1, 'assigned', 'Migrar facturas'),
    notification(2, 'commented', 'Revisar inventario', at),
  ]);
  open('/');
  const panel = within(await openPanel());
  const assigned = await panel.findByRole('link', {
    name: /Le asignaron Migrar facturas/,
  });
  expect(assigned.getAttribute('href')).toBe(
    '/boards/' + ids.board + '/items/' + task,
  );
  expect(assigned.textContent).toMatch(/No leída/);
  const commented = panel.getByRole('link', {
    name: /Nuevo comentario en Revisar inventario/,
  });
  expect(commented.textContent).not.toMatch(/No leída/);
  panel.getByRole('button', { name: 'Marcar como leída: Migrar facturas' });
  panel.getByRole('button', {
    name: 'Marcar como no leída: Revisar inventario',
  });
});

it('filters to unread notifications', async () => {
  server.use(session());
  const { lists } = handlers([
    notification(1, 'assigned', 'Migrar facturas'),
    notification(2, 'commented', 'Revisar inventario', at),
  ]);
  open('/');
  const panel = within(await openPanel());
  await panel.findByRole('link', { name: /Revisar inventario/ });
  const all = panel.getByRole('button', { name: 'Todas' });
  expect(all.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(panel.getByRole('button', { name: 'No leídas' }));
  await panel.findByRole('link', { name: /Migrar facturas/ });
  expect(panel.queryByRole('link', { name: /Revisar inventario/ })).toBeNull();
  expect(lists.at(-1)?.get('unread')).toBe('true');
  expect(
    panel
      .getByRole('button', { name: 'No leídas' })
      .getAttribute('aria-pressed'),
  ).toBe('true');
});

it('marks an entry read and opens its item when clicked', async () => {
  taskHandlers();
  const { writes } = handlers([notification(1, 'assigned', 'Tarea 1')]);
  const app = open('/');
  const panel = within(await openPanel());
  fireEvent.click(
    await panel.findByRole('link', { name: /Le asignaron Tarea 1/ }),
  );
  await waitFor(() =>
    expect(app.router.state.location.pathname).toBe(
      '/boards/' + ids.board + '/items/' + task,
    ),
  );
  await waitFor(() =>
    expect(writes).toEqual([
      {
        method: 'patch',
        path: '/v1/notifications/' + uuid(901),
        body: { read: true },
      },
    ]),
  );
  expect(screen.queryByRole('dialog', { name: 'Notificaciones' })).toBeNull();
  await bell('Notificaciones');
});

it('toggles an entry between read and unread', async () => {
  server.use(session());
  const { writes } = handlers([
    notification(1, 'commented', 'Revisar inventario', at),
  ]);
  open('/');
  const panel = within(await openPanel());
  fireEvent.click(
    await panel.findByRole('button', {
      name: 'Marcar como no leída: Revisar inventario',
    }),
  );
  await bell('Notificaciones, 1 sin leer');
  expect(writes).toEqual([
    {
      method: 'patch',
      path: '/v1/notifications/' + uuid(901),
      body: { read: false },
    },
  ]);
  fireEvent.click(
    await panel.findByRole('button', {
      name: 'Marcar como leída: Revisar inventario',
    }),
  );
  await bell('Notificaciones');
  expect(writes.at(-1)?.body).toEqual({ read: true });
});

it('marks every notification read', async () => {
  server.use(session());
  const { writes } = handlers([
    notification(1, 'assigned', 'Migrar facturas'),
    notification(2, 'commented', 'Revisar inventario'),
  ]);
  open('/');
  await bell('Notificaciones, 2 sin leer');
  const panel = within(await openPanel());
  fireEvent.click(
    await panel.findByRole('button', { name: 'Marcar todas como leídas' }),
  );
  await bell('Notificaciones');
  expect(writes).toEqual([
    { method: 'post', path: '/v1/notifications/read-all', body: null },
  ]);
  await waitFor(() => expect(panel.queryByText(/^No leída\.$/)).toBeNull());
});

it('loads more notifications page by page', async () => {
  server.use(session());
  const { lists } = handlers([], {
    pages: {
      first: {
        items: [notification(1, 'assigned', 'Migrar facturas')],
        next: 'c1',
      },
      c1: {
        items: [notification(2, 'commented', 'Revisar inventario')],
        next: null,
      },
    },
  });
  open('/');
  const panel = within(await openPanel());
  await panel.findByRole('link', { name: /Migrar facturas/ });
  fireEvent.click(panel.getByRole('button', { name: 'Cargar más' }));
  await panel.findByRole('link', { name: /Revisar inventario/ });
  expect(lists.at(-1)?.get('cursor')).toBe('c1');
  expect(panel.queryByRole('button', { name: 'Cargar más' })).toBeNull();
});

it('explains when there are no notifications', async () => {
  server.use(session());
  handlers([notification(1, 'assigned', 'Migrar facturas', at)]);
  open('/');
  const panel = within(await openPanel());
  await panel.findByRole('link', { name: /Migrar facturas/ });
  fireEvent.click(panel.getByRole('button', { name: 'No leídas' }));
  await panel.findByText('No tiene notificaciones sin leer.');
  expect(
    panel.getByRole('button', { name: 'Marcar todas como leídas' }),
  ).toHaveProperty('disabled', true);
});

it('explains when the list is empty', async () => {
  server.use(session());
  handlers([]);
  open('/');
  const panel = within(await openPanel());
  await panel.findByText('No tiene notificaciones.');
});

it('reports a list that failed to load', async () => {
  server.use(session());
  handlers([], { listStatus: 500 });
  open('/');
  const panel = within(await openPanel());
  expect((await panel.findByRole('alert')).textContent).toMatch(
    /No se pudo completar la solicitud/,
  );
  panel.getByRole('button', { name: 'Reintentar' });
});

const failWith = (method: 'post' | 'patch', status: number) =>
  server.use(
    http[method](
      method === 'post'
        ? '*/v1/notifications/read-all'
        : '*/v1/notifications/:id',
      () => HttpResponse.json({ code: 'FAILED' }, { status }),
    ),
  );

it('keeps the list and reports a failed mark-all', async () => {
  server.use(session());
  handlers([notification(1, 'assigned', 'Migrar facturas')]);
  failWith('post', 500);
  open('/');
  const panel = within(await openPanel());
  await panel.findByRole('link', { name: /Migrar facturas/ });
  fireEvent.click(
    await panel.findByRole('button', { name: 'Marcar todas como leídas' }),
  );
  expect((await panel.findByRole('alert')).textContent).toMatch(
    /No se pudo completar la solicitud/,
  );
  panel.getByRole('link', { name: /Migrar facturas/ });
  expect(panel.getByText(/^No leída\.$/)).toBeTruthy();
  await bell('Notificaciones, 1 sin leer');
});

it('ends the session when mark-all answers 401', async () => {
  const dispatch = vi.spyOn(window, 'dispatchEvent');
  server.use(session());
  handlers([notification(1, 'assigned', 'Migrar facturas')]);
  open('/');
  const panel = within(await openPanel());
  await panel.findByRole('link', { name: /Migrar facturas/ });
  // The session is gone from here on: the login screen must not bounce back.
  server.use(http.get('*/api/auth/get-session', () => HttpResponse.json(null)));
  failWith('post', 401);
  fireEvent.click(
    panel.getByRole('button', { name: 'Marcar todas como leídas' }),
  );
  await screen.findByRole('heading', { name: 'Iniciar sesión' });
  expect(
    dispatch.mock.calls.filter(([event]) => event.type === 'session-ended'),
  ).toHaveLength(1);
});

it('reports a failed read toggle and keeps the entry as it was', async () => {
  server.use(session());
  handlers([notification(1, 'assigned', 'Migrar facturas')]);
  failWith('patch', 400);
  open('/');
  const panel = within(await openPanel());
  fireEvent.click(
    await panel.findByRole('button', {
      name: 'Marcar como leída: Migrar facturas',
    }),
  );
  expect((await panel.findByRole('alert')).textContent).toBe(
    'No se pudo actualizar la notificación.',
  );
  panel.getByRole('button', { name: 'Marcar como leída: Migrar facturas' });
  await bell('Notificaciones, 1 sin leer');
});
