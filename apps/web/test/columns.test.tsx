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
  item,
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
const menuButton = (title: string, groupName = 'Pendientes') =>
  screen.findByRole('button', {
    name: 'Opciones de la columna «' + title + '» en «' + groupName + '»',
  });
async function openMenu(title: string, groupName?: string) {
  const opener = await menuButton(title, groupName);
  fireEvent.click(opener);
  await screen.findByRole('dialog', { name: 'Columna «' + title + '»' });
  return opener;
}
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
  // Nothing to edit yet: focus starts on adding the first option.
  expect(document.activeElement!.textContent).toBe('Agregar opción');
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

const labels = [
  { id: 'working', name: 'En curso', color: '#fdab3d' },
  { id: 'done', name: 'Listo', color: '#00c875' },
];
const status = column(ids.status, 'Estado', 'status', { labels });
const dropdown = column(ids.dropdown, 'Prioridad', 'dropdown', {
  options: [
    { id: 'high', label: 'Alta' },
    { id: 'low', label: 'Baja' },
  ],
});
const number = column(ids.number, 'Costo', 'number', {
  decimals: 2,
  unit: 'MXN',
});
const abc = [plain(1, 'A'), plain(2, 'B'), plain(3, 'C')];
const menuItems = () =>
  within(screen.getByRole('dialog'))
    .getAllByRole('button')
    .map((button) => button.textContent);
const labelsDialog = async () => {
  const opener = await openMenu('Estado');
  await click('Editar etiquetas');
  await screen.findByRole('dialog', { name: 'Etiquetas de «Estado»' });
  return opener;
};

it('offers in each menu what its column type can change', async () => {
  setupColumns({
    columns: [status, dropdown, number, plain(1, 'Notas')],
    groups: twoGroups,
  });
  await openBoard();
  const common = [
    'Mover a la izquierda',
    'Mover a la derecha',
    'Archivar columna',
  ];
  for (const [title, own] of [
    ['Estado', ['Editar etiquetas']],
    ['Prioridad', ['Editar opciones']],
    ['Costo', ['Formato de número']],
    ['Notas', []],
  ] as const) {
    const opener = await openMenu(title, 'Hecho');
    expect(opener.getAttribute('aria-expanded')).toBe('true');
    expect(menuItems()).toEqual(['Cambiar nombre', ...own, ...common]);
    expect(document.activeElement!.textContent).toBe('Cambiar nombre');
    escape();
    await noDialog();
    expect(document.activeElement).toBe(opener);
  }
  // The menu button does not become part of the header's name.
  expect(
    within(await region('Hecho')).getAllByRole('columnheader', {
      name: 'Estado',
    }),
  ).toHaveLength(1);
});

it('renames a column', async () => {
  const { writes } = setupColumns({ columns: [plain(1, 'Notas')] });
  const app = await openBoard();
  const opener = await openMenu('Notas');
  await click('Cambiar nombre');
  await screen.findByRole('dialog', { name: 'Cambiar nombre de «Notas»' });
  expect(value('Nombre de la columna')).toBe('Notas');
  expect(document.activeElement).toBe(
    screen.getByLabelText('Nombre de la columna'),
  );
  await fill('Nombre de la columna', '   ');
  await click('Guardar');
  await screen.findByText('Revise el campo «Nombre de la columna».');
  await fill('Nombre de la columna', ' Avances ');
  await click('Guardar');
  await noDialog();
  expect(writes).toMatchObject([
    {
      method: 'PATCH',
      path: '/v1/columns/' + uuid(61),
      body: { title: 'Avances' },
    },
  ]);
  expect(await headers()).toEqual(['Tarea', 'Avances', '']);
  expect(document.activeElement).toBe(opener);
  await idle(app);
});

it('edits labels without changing their ids', async () => {
  const { writes } = setupColumns({
    columns: [status],
    items: () => [
      item(1, 'Tarea 1', ids.todo, { [ids.status]: { labelId: 'done' } }),
    ],
  });
  const app = await openBoard();
  await labelsDialog();
  await fill('Nombre de la etiqueta 2', 'Terminado');
  await fill('Color de la etiqueta 2', '#112233');
  await click('Subir etiqueta 2');
  expect(value('Nombre de la etiqueta 1')).toBe('Terminado');
  // The first label cannot go further up: focus stays on its other arrow.
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: 'Bajar etiqueta 1' }),
  );
  await click('Agregar etiqueta');
  await fill('Nombre de la etiqueta 3', 'En pausa');
  await click('Guardar');
  await noDialog();
  expect(writes).toHaveLength(1);
  expect(writes[0]!.body).toEqual({
    settings: {
      labels: [
        { id: 'done', name: 'Terminado', color: '#112233' },
        { id: 'working', name: 'En curso', color: '#fdab3d' },
        {
          id: expect.any(String),
          name: 'En pausa',
          color: expect.stringMatching(/^#[0-9a-f]{6}$/),
        },
      ],
    },
  });
  // The task keeps its value under the new name.
  const row = screen.getByRole('link', { name: 'Tarea 1' }).closest('tr')!;
  within(row).getByText('Terminado');
  await idle(app);
});

it('warns before removing a label that tasks may use', async () => {
  const { writes } = setupColumns({
    columns: [status],
    items: () => [
      item(1, 'Tarea 1', ids.todo, { [ids.status]: { labelId: 'done' } }),
    ],
  });
  const app = await openBoard();
  await labelsDialog();
  const warning = () => screen.queryByText(/dejarán de mostrar ese valor/);
  // A label that was never saved has no tasks to warn about.
  await click('Agregar etiqueta');
  await click('Quitar etiqueta 3');
  expect(warning()).toBeNull();
  await click('Quitar etiqueta 2');
  expect(warning()!.textContent).toContain('«Listo»');
  expect(writes).toHaveLength(0);
  // At least one label stays.
  screen.getByText('Debe quedar al menos una etiqueta.');
  expect(
    screen.getByRole<HTMLButtonElement>('button', {
      name: 'Quitar etiqueta 1',
    }).disabled,
  ).toBe(true);
  await click('Guardar');
  await noDialog();
  expect(writes[0]!.body).toEqual({ settings: { labels: [labels[0]] } });

  // The task shows no value and takes a new one.
  await idle(app);
  const cell = screen.getByRole('button', {
    name: 'Editar Estado de «Tarea 1»',
  });
  expect(cell.textContent).toBe('—');
  const values: unknown[] = [];
  server.use(
    http.patch('*/v1/items/:itemId/columns/:columnId', async ({ request }) => {
      const body = (await request.json()) as { value: unknown };
      values.push(body.value);
      return HttpResponse.json({
        itemId: uuid(101),
        columnId: ids.status,
        value: body.value,
        updatedById: 'a'.repeat(32),
        updatedAt: at,
      });
    }),
  );
  fireEvent.click(cell);
  fireEvent.change(screen.getByLabelText('Estado de «Tarea 1»'), {
    target: { value: 'working' },
  });
  await waitFor(() => expect(values).toEqual([{ labelId: 'working' }]));
  await screen.findByRole('button', { name: 'Editar Estado de «Tarea 1»' });
  await idle(app);
});

it('drops removed dropdown options from what an editor saves', async () => {
  const { writes } = setupColumns({
    columns: [dropdown],
    items: () => [
      item(1, 'Tarea 1', ids.todo, {
        [ids.dropdown]: { optionIds: ['high', 'low'] },
      }),
    ],
  });
  const app = await openBoard();
  await openMenu('Prioridad');
  await click('Editar opciones');
  await click('Quitar opción 1');
  screen.getByText(/«Alta» dejarán de mostrar ese valor/);
  // Unlike labels, every option may go.
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Quitar opción 1' })
      .disabled,
  ).toBe(false);
  await click('Guardar');
  await noDialog();
  expect(writes[0]!.body).toEqual({
    settings: { options: [{ id: 'low', label: 'Baja' }] },
  });
  await idle(app);
  const cell = screen.getByRole('button', {
    name: 'Editar Prioridad de «Tarea 1»',
  });
  expect(cell.textContent).toBe('Baja');
  fireEvent.click(cell);
  expect(
    screen
      .getAllByRole<HTMLInputElement>('checkbox')
      .map((box) => [box.closest('label')!.textContent, box.checked]),
  ).toEqual([['Baja', true]]);
});

it('names a filter value whose label was removed', async () => {
  setupColumns({ columns: [status] });
  const filter = [{ columnId: ids.status, op: 'any_of', value: ['gone'] }];
  await openBoard(
    boardPath + '?filter=' + encodeURIComponent(JSON.stringify(filter)),
  );
  screen.getByText('Estado es cualquiera de: Valor no disponible');
});

it('changes the format of a number column', async () => {
  const { writes } = setupColumns({
    columns: [number],
    items: () => [
      item(1, 'Tarea 1', ids.todo, { [ids.number]: { number: 12.5 } }),
    ],
  });
  const app = await openBoard();
  const formatDialog = async () => {
    await openMenu('Costo');
    await click('Formato de número');
    await screen.findByRole('dialog', { name: 'Formato de «Costo»' });
  };
  await formatDialog();
  expect(value('Decimales')).toBe('2');
  expect(value('Unidad')).toBe('MXN');
  screen.getByText('Ejemplo: 12.345,50 MXN');
  await fill('Decimales', '0');
  await fill('Unidad', ' kg ');
  await click('Guardar');
  await noDialog();
  expect(writes[0]!.body).toEqual({ settings: { decimals: 0, unit: 'kg' } });
  await screen.findByText('13 kg');
  await formatDialog();
  await fill('Decimales', '');
  await fill('Unidad', '');
  await click('Guardar');
  await noDialog();
  expect(writes[1]!.body).toEqual({ settings: {} });
  await idle(app);
});

it.each([
  ['A', 'derecha', { afterId: uuid(62) }, ['B', 'A', 'C']],
  ['B', 'izquierda', { beforeId: uuid(61) }, ['B', 'A', 'C']],
  ['C', 'izquierda', { afterId: uuid(61) }, ['A', 'C', 'B']],
  ['B', 'derecha', { afterId: uuid(63) }, ['A', 'C', 'B']],
])(
  'moves column %s to the %s with one anchor',
  async (title, side, placement, order) => {
    const { writes } = setupColumns({ columns: abc });
    const app = await openBoard();
    const opener = await openMenu(title);
    await click('Mover a la ' + side);
    await noDialog();
    expect(writes).toMatchObject([{ method: 'PATCH', body: { placement } }]);
    expect(await headers()).toEqual(['Tarea', ...order, '']);
    expect(document.activeElement).toBe(opener);
    await idle(app);
  },
);

it('stops moving at both ends', async () => {
  setupColumns({ columns: abc });
  await openBoard();
  const disabled = (side: string) =>
    screen.getByRole<HTMLButtonElement>('button', {
      name: 'Mover a la ' + side,
    }).disabled;
  for (const [title, left, right] of [
    ['A', true, false],
    ['B', false, false],
    ['C', false, true],
  ] as const) {
    await openMenu(title);
    expect([disabled('izquierda'), disabled('derecha')]).toEqual([left, right]);
    escape();
    await noDialog();
  }
});

it('archives a column only after a confirmation', async () => {
  const { writes } = setupColumns({ columns: abc });
  const app = await openBoard();
  const opener = await openMenu('B');
  await click('Archivar columna');
  const dialog = await screen.findByRole('dialog', {
    name: 'Archivar la columna «B»',
  });
  // Nothing on the web restores it.
  within(dialog).getByText(/no se puede recuperar desde esta aplicación/);
  expect(document.activeElement!.textContent).toBe('Cancelar');
  await click('Cancelar');
  await noDialog();
  expect(document.activeElement).toBe(opener);
  expect(writes).toHaveLength(0);

  await openMenu('B');
  await click('Archivar columna');
  await click('Archivar columna');
  await noDialog();
  expect(writes).toMatchObject([
    { method: 'DELETE', path: '/v1/columns/' + uuid(62) },
  ]);
  expect(await headers()).toEqual(['Tarea', 'A', 'C', '']);
  // Its menu button is gone, so focus goes to the "+" of the same header.
  expect(document.activeElement).toBe(await addButton());
  await idle(app);
});

it('offers clearing a filter on a column that was just archived', async () => {
  const board = setupColumns({
    columns: [plain(1, 'Notas')],
    items: () => [item(1, 'Tarea 1')],
    fail: (query) =>
      query.has('filter') && board.state.columns.length === 0 ? 400 : null,
  });
  const filter = [{ columnId: uuid(61), op: 'is_empty' }];
  const app = await openBoard(
    boardPath + '?filter=' + encodeURIComponent(JSON.stringify(filter)),
  );
  await screen.findByRole('link', { name: 'Tarea 1' });
  await openMenu('Notas');
  await click('Archivar columna');
  await click('Archivar columna');
  const alert = await screen.findByRole('alert');
  within(alert).getByText('Algunos filtros ya no son válidos.');
  await noDialog();
  fireEvent.click(
    within(alert).getByRole('button', { name: 'Quitar filtros' }),
  );
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  await screen.findByRole('link', { name: 'Tarea 1' });
  await idle(app);
});

it('keeps the filter builder usable when its column goes away', async () => {
  setupColumns({ columns: abc });
  const app = await openBoard();
  await click('Filtrar');
  expect(value('Columna')).toBe(uuid(61));
  await openMenu('A');
  await click('Archivar columna');
  await click('Archivar columna');
  await noDialog();
  expect(value('Columna')).toBe(uuid(62));
  await idle(app);
});

it.each([
  [403, 'FORBIDDEN', /No tiene permiso para cambiar las columnas/],
  [404, 'NOT_FOUND', /ya no está disponible/],
  [409, 'CONFLICT', /Actualice la página/],
])(
  'keeps each dialog and its input when saving fails (%s)',
  async (code, name, message) => {
    const { state, writes } = setupColumns({ columns: [status, number] });
    state.fail = { status: code, code: name };
    const app = await openBoard();
    const failed = async () => {
      expect((await screen.findByRole('alert')).textContent).toMatch(message);
      return within(screen.getByRole('dialog'));
    };
    const cancel = async () => {
      await click('Cancelar');
      await noDialog();
    };
    await openMenu('Costo');
    await click('Cambiar nombre');
    await fill('Nombre de la columna', 'Gasto');
    await click('Guardar');
    await failed();
    expect(value('Nombre de la columna')).toBe('Gasto');
    await cancel();

    await labelsDialog();
    await fill('Nombre de la etiqueta 1', 'Haciendo');
    await click('Guardar');
    await failed();
    expect(value('Nombre de la etiqueta 1')).toBe('Haciendo');
    await cancel();

    await openMenu('Costo');
    await click('Formato de número');
    await fill('Unidad', 'USD');
    await click('Guardar');
    await failed();
    expect(value('Unidad')).toBe('USD');
    await cancel();

    await openMenu('Costo');
    await click('Archivar columna');
    await click('Archivar columna');
    (await failed()).getByRole('button', { name: 'Archivar columna' });
    await cancel();

    await openMenu('Costo');
    await click('Mover a la izquierda');
    (await failed()).getByRole('button', { name: 'Mover a la izquierda' });
    expect(writes).toHaveLength(5);
    expect(await headers()).toEqual(['Tarea', 'Estado', 'Costo', '']);
    await idle(app);
  },
);

it.each([
  ['Cambiar nombre', 'Guardar'],
  ['Mover a la derecha', undefined],
])('ends the session when «%s» answers 401', async (action, submit) => {
  const { state } = setupColumns({ columns: abc });
  state.fail = { status: 401, code: 'UNAUTHORIZED' };
  const app = await openBoard();
  await openMenu('A');
  await click(action);
  if (submit) await click(submit);
  await screen.findByRole('heading', { name: 'Iniciar sesión' });
  await noDialog();
  await idle(app);
});
