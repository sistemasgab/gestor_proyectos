// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { createColumnSchema, IDEMPOTENCY_KEY_HEADER } from '@gab/shared';
import {
  at,
  boardHandlers,
  column,
  editor,
  group,
  ids,
  page,
  region,
  uuid,
} from './board-fixtures';
import { click, fill, open, server, setupScreens } from './support';

setupScreens();

const boardPath = '/boards/' + ids.board;
const owner = [...editor, 'column.write'];
type Column = ReturnType<typeof column>;
type Fail = { status: number; code: string } | null;
type Write = {
  method: string;
  path: string;
  body: Record<string, unknown>;
  key: string | null;
};
const twoGroups = [group(ids.todo, 'Pendientes'), group(ids.done, 'Hecho')];

// A board whose columns follow the writes the web sends: requests are
// recorded, `fail` answers them with an error instead, and `gate` (when set)
// holds their responses until it resolves.
function setupColumns({
  columns = [] as Column[],
  capabilities = owner,
  ...options
}: Parameters<typeof boardHandlers>[0] & { columns?: Column[] } = {}) {
  const state = {
    columns: [...columns],
    fail: null as Fail,
    gate: null as Promise<void> | null,
  };
  const writes: Write[] = [];
  const requests = boardHandlers({ capabilities, ...options });
  const record = async (request: Request) => {
    const text = await request.text();
    const body = (text ? JSON.parse(text) : {}) as Record<string, unknown>;
    writes.push({
      method: request.method,
      path: new URL(request.url).pathname,
      body,
      key: request.headers.get(IDEMPOTENCY_KEY_HEADER),
    });
    await state.gate;
    return body;
  };
  const failure = () =>
    state.fail &&
    HttpResponse.json({ code: state.fail.code }, { status: state.fail.status });
  // Mirrors the API's single-anchor placement; no anchor appends.
  const place = (row: Column, placement?: unknown) => {
    const { afterId, beforeId } = (placement ?? {}) as {
      afterId?: string;
      beforeId?: string;
    };
    const rest = state.columns.filter((c) => c.id !== row.id);
    const index = afterId
      ? rest.findIndex((c) => c.id === afterId) + 1
      : beforeId
        ? rest.findIndex((c) => c.id === beforeId)
        : rest.length;
    rest.splice(index, 0, row);
    state.columns = rest;
  };
  server.use(
    http.get('*/v1/boards/:boardId/columns', () => page(state.columns)),
    http.post('*/v1/boards/:boardId/columns', async ({ request }) => {
      const body = await record(request);
      const failed = failure();
      if (failed) return failed;
      const { type, title, settings } = createColumnSchema.parse(body);
      const created = column(
        uuid(200 + writes.length),
        title,
        type,
        settings as object,
      );
      place(created, body.placement);
      return HttpResponse.json(created, { status: 201 });
    }),
    http.patch('*/v1/columns/:columnId', async ({ request, params }) => {
      const body = await record(request);
      const failed = failure();
      if (failed) return failed;
      const { placement, ...data } = body;
      const updated = {
        ...state.columns.find((c) => c.id === params.columnId)!,
        ...data,
      };
      if (placement) place(updated, placement);
      else
        state.columns = state.columns.map((c) =>
          c.id === updated.id ? updated : c,
        );
      return HttpResponse.json(updated);
    }),
    http.delete('*/v1/columns/:columnId', async ({ request, params }) => {
      await record(request);
      const failed = failure();
      if (failed) return failed;
      state.columns = state.columns.filter((c) => c.id !== params.columnId);
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return { state, writes, requests };
}
type App = ReturnType<typeof open>;
// Waits for every read, so no request outlives its test.
const idle = (app: App) =>
  waitFor(() => expect(app.client.isFetching()).toBe(0));
async function openBoard(path = boardPath) {
  const app = open(path);
  await screen.findByRole('heading', { name: 'Departamento de sistemas' });
  await idle(app);
  return app;
}
const noDialog = () =>
  waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
const headers = async (groupName = 'Pendientes') =>
  within(
    await within(await region(groupName)).findByRole('table', {
      name: groupName,
    }),
  )
    .getAllByRole('columnheader')
    .map((th) => th.textContent);
const addButton = (groupName = 'Pendientes') =>
  screen.findByRole('button', {
    name: 'Agregar columna en «' + groupName + '»',
  });
async function openPicker(groupName?: string) {
  const opener = await addButton(groupName);
  fireEvent.click(opener);
  const dialog = await screen.findByRole('dialog', { name: 'Agregar columna' });
  return { opener, dialog };
}
const typeNames = () =>
  within(screen.getByRole('list', { name: 'Tipos de columna' }))
    .getAllByRole('button')
    .map((button) => button.textContent);
const pick = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const value = (label: string) =>
  screen.getByLabelText<HTMLInputElement>(label).value;
const escape = () =>
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
const plain = (n: number, title: string) => column(uuid(60 + n), title, 'text');

it('shows the header and the add button in empty groups', async () => {
  setupColumns({ columns: [plain(1, 'Notas')], groups: twoGroups });
  await openBoard();
  for (const name of ['Pendientes', 'Hecho']) {
    expect(await headers(name)).toEqual(['Tarea', 'Notas', '']);
    within(await region(name)).getByText('Este grupo no tiene tareas.');
    // Each repeated header names its group.
    await addButton(name);
  }
  screen.getByText(/Use el botón \+ de la tabla para agregar/);
});

it('offers the eight column types and searches them', async () => {
  setupColumns();
  await openBoard();
  await openPicker();
  expect(typeNames()).toEqual([
    'Estado',
    'Personas',
    'Fecha',
    'Números',
    'Texto',
    'Texto largo',
    'Desplegable',
    'Archivos',
  ]);
  await fill('Buscar tipo de columna', 'NUMERO');
  expect(typeNames()).toEqual(['Números']);
  await fill('Buscar tipo de columna', 'texto');
  expect(typeNames()).toEqual(['Texto', 'Texto largo']);
  await fill('Buscar tipo de columna', 'fórmula');
  screen.getByText('Ningún tipo de columna coincide con la búsqueda.');
});

it.each([
  ['Personas', 'people'],
  ['Fecha', 'date'],
  ['Números', 'number'],
  ['Texto', 'text'],
  ['Texto largo', 'long_text'],
  ['Archivos', 'files'],
])('adds a «%s» column at the end with one click', async (name, type) => {
  const { writes } = setupColumns({ columns: [plain(1, 'Notas')] });
  const app = await openBoard();
  await openPicker();
  pick(name);
  await noDialog();
  // Without a placement the API appends the column.
  expect(writes).toEqual([
    {
      method: 'POST',
      path: '/v1/boards/' + ids.board + '/columns',
      body: { type, title: name, settings: {} },
      key: expect.any(String),
    },
  ]);
  expect(await headers()).toEqual(['Tarea', 'Notas', name, '']);
  expect(document.activeElement).toBe(await addButton());
  await idle(app);
});

it('adds a status column with three labels', async () => {
  const { writes } = setupColumns();
  const app = await openBoard();
  await openPicker();
  pick('Estado');
  await noDialog();
  const { labels } = writes[0]!.body.settings as { labels: { id: string }[] };
  expect(labels).toEqual([
    { id: expect.any(String), name: 'En curso', color: '#fdab3d' },
    { id: expect.any(String), name: 'Listo', color: '#00c875' },
    { id: expect.any(String), name: 'Detenido', color: '#df2f4a' },
  ]);
  expect(new Set(labels.map((l) => l.id)).size).toBe(3);

  // The next one gets its own title and label ids.
  await openPicker();
  pick('Estado');
  await noDialog();
  expect(writes[1]!.body.title).toBe('Estado 2');
  const next = writes[1]!.body.settings as { labels: { id: string }[] };
  expect(next.labels[0]!.id).not.toBe(labels[0]!.id);
  await idle(app);
});

it('gives a new column a title no other column has', async () => {
  const { writes } = setupColumns({
    columns: [plain(1, 'fecha'), plain(2, 'Fecha 2')],
  });
  const app = await openBoard();
  await openPicker();
  pick('Fecha');
  await noDialog();
  expect(writes[0]!.body.title).toBe('Fecha 3');
  await idle(app);
});

it('opens the options of a new dropdown', async () => {
  const { state, writes } = setupColumns();
  const app = await openBoard();
  const { opener } = await openPicker();
  pick('Desplegable');
  await screen.findByRole('dialog', { name: 'Opciones de «Desplegable»' });
  expect(writes[0]!.body).toEqual({
    type: 'dropdown',
    title: 'Desplegable',
    settings: { options: [] },
  });
  await click('Agregar opción');
  expect(document.activeElement).toBe(screen.getByLabelText('Opción 1'));
  await fill('Opción 1', ' Norte ');
  await click('Agregar opción');
  // Every option needs a name.
  await click('Guardar');
  await screen.findByText('Escriba el nombre de cada opción.');
  expect(writes).toHaveLength(1);
  await fill('Opción 2', 'Sur');
  await click('Guardar');
  await noDialog();
  expect(writes[1]).toMatchObject({
    method: 'PATCH',
    path: '/v1/columns/' + state.columns[0]!.id,
    body: {
      settings: {
        options: [
          { id: expect.any(String), label: 'Norte' },
          { id: expect.any(String), label: 'Sur' },
        ],
      },
    },
  });
  expect(document.activeElement).toBe(opener);
  await idle(app);
});

it('keeps one picker open, closes it with Escape and returns focus', async () => {
  setupColumns({ groups: twoGroups });
  await openBoard();
  const { opener } = await openPicker('Hecho');
  expect(document.activeElement).toBe(
    screen.getByLabelText('Buscar tipo de columna'),
  );
  expect(opener.getAttribute('aria-expanded')).toBe('true');
  const other = await addButton('Pendientes');
  expect(other.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(other);
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(opener.getAttribute('aria-expanded')).toBe('false');
  escape();
  await noDialog();
  expect(document.activeElement).toBe(other);
  // A press on the backdrop closes it too.
  const { dialog } = await openPicker();
  // Outside every scrolling table, so nothing clips it.
  expect(dialog.closest('.table-scroll')).toBeNull();
  fireEvent.click(dialog);
  await noDialog();
});

it('adds one column on a double click', async () => {
  const { state, writes } = setupColumns();
  let release = () => {};
  state.gate = new Promise((resolve) => (release = resolve));
  const app = await openBoard();
  await openPicker();
  pick('Texto');
  pick('Texto');
  await screen.findByText('Agregando la columna…');
  release();
  await noDialog();
  expect(writes).toHaveLength(1);
  await idle(app);
});

it.each([
  [403, 'FORBIDDEN', /No tiene permiso para cambiar las columnas/],
  [404, 'NOT_FOUND', /ya no está disponible/],
  [409, 'CONFLICT', /Actualice la página/],
  [500, 'INTERNAL_ERROR', /Compruebe su conexión/],
])(
  'keeps the picker and its search when adding fails (%s)',
  async (status, code, message) => {
    const { state, writes } = setupColumns();
    state.fail = { status, code };
    const app = await openBoard();
    await openPicker();
    await fill('Buscar tipo de columna', 'est');
    pick('Estado');
    expect((await screen.findByRole('alert')).textContent).toMatch(message);
    expect(value('Buscar tipo de columna')).toBe('est');
    // A retry is the same action, also after reopening the picker.
    escape();
    await noDialog();
    await openPicker();
    state.fail = null;
    pick('Estado');
    await noDialog();
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual(writes[0]);
    await idle(app);
  },
);

it('ends the session when adding answers 401', async () => {
  const { state } = setupColumns();
  state.fail = { status: 401, code: 'UNAUTHORIZED' };
  const app = await openBoard();
  await openPicker();
  pick('Texto');
  await screen.findByRole('heading', { name: 'Iniciar sesión' });
  await noDialog();
  await idle(app);
});

it.each([
  ['users without column.write', { capabilities: editor }],
  ['archived boards', { archivedAt: at }],
])('hides every column control from %s', async (_, options) => {
  setupColumns({ columns: [plain(1, 'Notas')], ...options });
  await openBoard();
  expect(await headers()).toEqual(['Tarea', 'Notas']);
  expect(screen.queryByRole('button', { name: /columna/i })).toBeNull();
  expect(screen.queryByText(/Use el botón \+/)).toBeNull();
});
