// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { open, openTab, server, setupScreens, user } from './support';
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
const path = '/boards/' + ids.board + '/items/' + task;
const comment = (n = 1, body = 'Primera nota', authorId = owner) => ({
  id: uuid(700 + n),
  itemId: task,
  authorId,
  body,
  createdAt: at,
  updatedAt: at,
});
function handlers(
  options: Parameters<typeof taskHandlers>[0] = {},
  initial = [comment()],
) {
  taskHandlers(options);
  const state = {
    rows: initial,
    status: 0,
    gate: null as Promise<void> | null,
  };
  const writes: { method: string; body: unknown; key: string | null }[] = [];
  server.use(
    http.get('*/api/auth/get-session', () =>
      HttpResponse.json({
        session: { id: 'active' },
        user: { ...user, id: owner },
      }),
    ),
    http.get('*/v1/items/:itemId/comments', () => page(state.rows)),
    ...['post', 'patch', 'delete'].map((method) =>
      http[method as 'post'](
        method === 'post'
          ? '*/v1/items/:itemId/comments'
          : '*/v1/comments/:commentId',
        async ({ request, params }) => {
          const body =
            method === 'delete'
              ? null
              : ((await request.json()) as { body: string });
          writes.push({
            method,
            body,
            key: request.headers.get('Idempotency-Key'),
          });
          await state.gate;
          if (state.status)
            return HttpResponse.json(
              { code: 'CONFLICT' },
              { status: state.status },
            );
          if (method === 'post') {
            const row = comment(2, body!.body);
            state.rows = [...state.rows, row];
            return HttpResponse.json(row, { status: 201 });
          }
          if (method === 'patch') {
            const row = {
              ...state.rows.find((r) => r.id === params.commentId)!,
              body: body!.body,
            };
            state.rows = state.rows.map((r) => (r.id === row.id ? row : r));
            return HttpResponse.json(row);
          }
          state.rows = state.rows.filter((r) => r.id !== params.commentId);
          return new HttpResponse(null, { status: 204 });
        },
      ),
    ),
  );
  return { state, writes };
}
// Comments are the panel's default tab: no selection is needed to reach them.
const section = () => screen.findByRole('tabpanel', { name: 'Comentarios' });
async function change(label: string, value: string) {
  fireEvent.change(await screen.findByLabelText(label), { target: { value } });
}
async function press(name: string) {
  fireEvent.click(await within(await section()).findByRole('button', { name }));
}

it('lists plain text with author, timestamp and cursor pagination', async () => {
  handlers();
  const cursors: (string | null)[] = [];
  server.use(
    http.get('*/v1/items/:itemId/comments', ({ request }) => {
      const cursor = new URL(request.url).searchParams.get('cursor');
      cursors.push(cursor);
      return cursor
        ? page([comment(2, '<script>alert(1)</script>', 'b'.repeat(32))])
        : page([comment()], 'next');
    }),
  );
  open(path);
  await within(await section()).findByText('Primera nota');
  within(await section()).getByText('Bruno Díaz');
  expect((await section()).querySelector('time')?.dateTime).toBe(at);
  await press('Cargar más comentarios');
  await screen.findByText('<script>alert(1)</script>');
  within(await section()).getByText('Usuario sin acceso');
  expect((await section()).querySelector('script')).toBeNull();
  expect(cursors).toEqual([null, 'next']);
});

it('creates, edits and confirms deletion, refreshing the feed', async () => {
  const { writes } = handlers({}, []);
  open(path);
  await within(await section()).findByText('Aún no hay comentarios.');
  await change('Nuevo comentario', '  Una nota\ncon detalle  ');
  await press('Publicar comentario');
  await screen.findByText('Una nota con detalle');
  await waitFor(() =>
    expect(
      (screen.getByLabelText('Nuevo comentario') as HTMLTextAreaElement).value,
    ).toBe(''),
  );
  await press('Editar comentario');
  await change('Editar comentario', 'Nota corregida');
  await press('Guardar comentario');
  await screen.findByText('Nota corregida');
  await press('Eliminar comentario');
  expect(writes).toHaveLength(2);
  await within(await section()).findByText(/también sus archivos/);
  await press('Cancelar eliminación');
  expect(writes).toHaveLength(2);
  await press('Eliminar comentario');
  await press('Confirmar eliminación');
  await within(await section()).findByText('Aún no hay comentarios.');
  expect(writes.map((w) => w.method)).toEqual(['post', 'patch', 'delete']);
  expect(writes[0]?.body).toEqual({ body: 'Una nota\ncon detalle' });
  expect(writes[0]?.key).toBeTruthy();
});

it('validates with the shared schema and retains the draft and key on retry', async () => {
  const { state, writes } = handlers({}, []);
  open(path);
  await change('Nuevo comentario', '   ');
  await press('Publicar comentario');
  await screen.findByText(/Escriba un comentario/);
  expect(writes).toHaveLength(0);
  await change('Nuevo comentario', 'Reintentar');
  state.status = 503;
  await press('Publicar comentario');
  await within(await section()).findByRole('alert');
  expect(
    (screen.getByLabelText('Nuevo comentario') as HTMLTextAreaElement).value,
  ).toBe('Reintentar');
  state.status = 0;
  await press('Publicar comentario');
  await screen.findByText('Reintentar');
  expect(writes).toHaveLength(2);
  expect(writes[1]?.key).toBe(writes[0]?.key);
});

it.each([
  {
    name: 'viewer',
    capabilities: ['board.view'],
    archivedAt: null,
    itemArchivedAt: null,
    edit: false,
    remove: false,
    create: false,
  },
  {
    name: 'commenter',
    capabilities: ['board.view', 'comment.write'],
    archivedAt: null,
    itemArchivedAt: null,
    edit: true,
    remove: true,
    create: true,
  },
  {
    name: 'archived author',
    capabilities: ['board.view', 'comment.write'],
    archivedAt: null,
    itemArchivedAt: at,
    edit: false,
    remove: false,
    create: false,
  },
  {
    name: 'archived moderator',
    capabilities: ['board.view', 'comment.write', 'board.members.manage'],
    archivedAt: at,
    itemArchivedAt: null,
    edit: false,
    remove: true,
    create: false,
  },
])(
  'matches API permissions for $name',
  async ({
    capabilities,
    archivedAt,
    itemArchivedAt,
    edit,
    remove,
    create,
  }) => {
    handlers({ capabilities, archivedAt, itemArchivedAt });
    open(path);
    await screen.findByText('Primera nota');
    const view = within(await section());
    expect(!!view.queryByRole('button', { name: 'Editar comentario' })).toBe(
      edit,
    );
    expect(!!view.queryByRole('button', { name: 'Eliminar comentario' })).toBe(
      remove,
    );
    expect(!!view.queryByLabelText('Nuevo comentario')).toBe(create);
  },
);

it('moderators delete but never edit another author’s comment', async () => {
  handlers(
    { capabilities: ['board.view', 'comment.write', 'board.members.manage'] },
    [comment(1, 'Ajeno', 'b'.repeat(32))],
  );
  open(path);
  await screen.findByText('Ajeno');
  expect(
    within(await section()).queryByRole('button', {
      name: 'Editar comentario',
    }),
  ).toBeNull();
  await press('Eliminar comentario');
  await press('Confirmar eliminación');
  await screen.findByText('Aún no hay comentarios.');
});

it('keeps archived comments when the API reports attached-file conflict', async () => {
  const { state } = handlers({
    archivedAt: at,
    capabilities: ['board.view', 'board.members.manage'],
  });
  state.status = 409;
  open(path);
  await screen.findByText('Primera nota');
  await press('Eliminar comentario');
  await press('Confirmar eliminación');
  await screen.findByText(/archivado puede conservar archivos/);
  expect(screen.getByText('Primera nota')).toBeTruthy();
});

it('shows list errors and lets the user retry', async () => {
  handlers();
  let failed = true;
  server.use(
    http.get('*/v1/items/:itemId/comments', () =>
      failed ? HttpResponse.json({}, { status: 403 }) : page([]),
    ),
  );
  open(path);
  await within(await section()).findByRole('alert');
  failed = false;
  await press('Reintentar comentarios');
  await screen.findByText('Aún no hay comentarios.');
});

it('prevents duplicate writes while publishing', async () => {
  const { state, writes } = handlers({}, []);
  let release = () => {};
  state.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  open(path);
  await change('Nuevo comentario', 'Una vez');
  await press('Publicar comentario');
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(
    (screen.getByRole('button', { name: 'Publicando…' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  release();
  await screen.findByText('Una vez');
});

it.each(['x'.repeat(10001), 'a\u0000b'])(
  'rejects invalid comment bodies without a request',
  async (body) => {
    const { writes } = handlers({}, []);
    open(path);
    await change('Nuevo comentario', body);
    await press('Publicar comentario');
    await screen.findByText(/Escriba un comentario/);
    expect(writes).toHaveLength(0);
  },
);

it('changes the idempotency key when the failed payload changes', async () => {
  const { state, writes } = handlers({}, []);
  state.status = 503;
  open(path);
  await change('Nuevo comentario', 'Primero');
  await press('Publicar comentario');
  await within(await section()).findByRole('alert');
  await change('Nuevo comentario', 'Otro contenido');
  state.status = 0;
  await press('Publicar comentario');
  await screen.findByText('Otro contenido');
  expect(writes[1]?.key).not.toBe(writes[0]?.key);
});

it('retains earlier pages when loading more fails', async () => {
  handlers();
  server.use(
    http.get('*/v1/items/:itemId/comments', ({ request }) =>
      new URL(request.url).searchParams.has('cursor')
        ? HttpResponse.json({}, { status: 503 })
        : page([comment()], 'next'),
    ),
  );
  open(path);
  await screen.findByText('Primera nota');
  await press('Cargar más comentarios');
  await within(await section()).findByRole('alert');
  expect(screen.getByText('Primera nota')).toBeTruthy();
});

it('keeps the edit draft after forbidden and rate-limited saves', async () => {
  const { state } = handlers();
  open(path);
  await screen.findByText('Primera nota');
  await press('Editar comentario');
  await change('Editar comentario', 'No perder');
  state.status = 403;
  await press('Guardar comentario');
  await screen.findByText(/No se pudo guardar el comentario/);
  expect(
    (screen.getByLabelText('Editar comentario') as HTMLTextAreaElement).value,
  ).toBe('No perder');
  state.status = 429;
  await press('Guardar comentario');
  await screen.findByText(/Demasiados intentos/);
  state.status = 0;
  await press('Guardar comentario');
  await screen.findByText('No perder');
});

it('lets Escape cancel editing without closing the item panel', async () => {
  handlers();
  open(path);
  await screen.findByText('Primera nota');
  await press('Editar comentario');
  const input = await screen.findByLabelText('Editar comentario');
  expect(document.activeElement).toBe(input);
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(screen.getByRole('dialog', { name: 'Tarea 1' })).toBeTruthy();
  expect(screen.queryByLabelText('Editar comentario')).toBeNull();
  expect(document.activeElement).toBe(
    within(await section()).getByRole('button', { name: 'Editar comentario' }),
  );
});

it('never offers another author’s edit or delete to an editor', async () => {
  handlers({}, [comment(1, 'Ajeno', 'b'.repeat(32))]);
  open(path);
  await screen.findByText('Ajeno');
  const view = within(await section());
  expect(view.queryByRole('button', { name: 'Editar comentario' })).toBeNull();
  expect(
    view.queryByRole('button', { name: 'Eliminar comentario' }),
  ).toBeNull();
});

it('ends an expired session on create without restoring comment cache', async () => {
  const { state } = handlers({}, []);
  const app = open(path);
  await change('Nuevo comentario', 'Sesión vencida');
  state.status = 401;
  await press('Publicar comentario');
  await screen.findByRole('heading', { name: 'Iniciar sesión' });
  expect(app.client.getQueryData(['item', task, 'comments'])).toBeUndefined();
});

it('counts the comments on their tab once the whole feed is loaded', async () => {
  handlers();
  open(path);
  await screen.findByRole('tab', { name: 'Comentarios / 1' });
});

it('shows no count while more comments remain to load', async () => {
  handlers();
  server.use(
    http.get('*/v1/items/:itemId/comments', () => page([comment()], 'next')),
  );
  open(path);
  await screen.findByText('Primera nota');
  screen.getByRole('tab', { name: 'Comentarios' });
});

it('flags the tab when a publish fails while another tab is open', async () => {
  const { state, writes } = handlers({}, []);
  let release = () => {};
  state.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  state.status = 503;
  open(path);
  await change('Nuevo comentario', 'Pendiente');
  await press('Publicar comentario');
  await waitFor(() => expect(writes).toHaveLength(1));
  await openTab('Actividad');
  release();
  const tab = await screen.findByRole('tab', {
    name: /^Comentarios.*con errores/,
  });
  // Announced too: an alert inside a hidden panel is not read out.
  const notice = screen.getByText('Hay un error en «Comentarios».');
  expect(notice.getAttribute('role')).toBe('status');
  // Opening the tab shows the error and the draft; the flag is no longer needed.
  fireEvent.click(tab);
  await within(await section()).findByRole('alert');
  screen.getByRole('tab', { name: 'Comentarios' });
  expect(screen.queryByText('Hay un error en «Comentarios».')).toBeNull();
  expect(
    (screen.getByLabelText('Nuevo comentario') as HTMLTextAreaElement).value,
  ).toBe('Pendiente');
});
