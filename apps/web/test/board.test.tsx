// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { IDEMPOTENCY_KEY_HEADER } from '@gab/shared';
import { open, server, session, setupScreens } from './support';

setupScreens();

const at = '2026-12-01T10:00:00.000Z';
const uuid = (n: number) =>
  '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const owner = 'a'.repeat(32);
const ids = {
  workspace: uuid(1),
  otherWorkspace: uuid(2),
  board: uuid(10),
  otherBoard: uuid(11),
  todo: uuid(20),
  done: uuid(21),
  text: uuid(30),
  notes: uuid(31),
  status: uuid(32),
  people: uuid(33),
  date: uuid(34),
  number: uuid(35),
  dropdown: uuid(36),
  files: uuid(37),
};
const page = <T,>(items: T[], nextCursor: string | null = null) =>
  HttpResponse.json({ items, nextCursor });
const workspace = (id: string, name: string) => ({
  id,
  name,
  createdAt: at,
  updatedAt: at,
  archivedAt: null,
});
const board = (id: string, name: string, workspaceId = ids.workspace) => ({
  ...workspace(id, name),
  workspaceId,
  ownerId: owner,
  description: null,
  visibility: 'workspace',
});
const editor = [
  'board.view',
  'group.write',
  'item.write',
  'value.write',
  'comment.write',
  'file.write',
];
const detail = (
  capabilities = editor,
  archivedAt: string | null = null,
  archived = archivedAt !== null,
) => ({
  ...board(ids.board, 'Departamento de sistemas'),
  description: 'Solicitudes internas',
  role: capabilities.length > 1 ? 'editor' : 'viewer',
  capabilities,
  archivedAt,
  archived,
});
const positioned = (id: string, position: string) => ({
  id,
  boardId: ids.board,
  position,
  createdAt: at,
  updatedAt: at,
  archivedAt: null,
});
const group = (id: string, name: string, position = 'a') => ({
  ...positioned(id, position),
  name,
  color: '#579bfc',
});
const column = (
  id: string,
  title: string,
  type: string,
  settings: object = {},
) => ({ ...positioned(id, id), title, type, settings });
const columns = [
  column(ids.text, 'Referencia', 'text'),
  column(ids.notes, 'Notas', 'long_text'),
  column(ids.status, 'Estado', 'status', {
    labels: [{ id: 'done', name: 'Listo', color: '#00c875' }],
  }),
  column(ids.people, 'Responsable', 'people'),
  column(ids.date, 'Fecha', 'date'),
  column(ids.number, 'Costo', 'number', { decimals: 2, unit: 'MXN' }),
  column(ids.dropdown, 'Prioridad', 'dropdown', {
    options: [
      { id: 'high', label: 'Alta' },
      { id: 'urgent', label: 'Urgente' },
    ],
  }),
  column(ids.files, 'Archivos', 'files'),
];
const item = (
  n: number,
  name: string,
  groupId = ids.todo,
  values: Record<string, unknown> = {},
) => ({
  ...positioned(uuid(100 + n), 'a' + n),
  name,
  groupId,
  parentId: null,
  createdById: owner,
  values,
});
const people = [{ id: owner, name: 'Bruno Díaz' }];

type PageOf<T> = (groupId: string, cursor: string | null) => T;
function boardHandlers({
  capabilities = editor,
  archivedAt = null as string | null,
  archived = undefined as boolean | undefined,
  groups = [group(ids.todo, 'Pendientes')],
  items = (() => []) as PageOf<ReturnType<typeof item>[]>,
  next = (() => null) as PageOf<string | null>,
} = {}) {
  const requests: string[] = [];
  server.use(
    session(),
    http.get('*/v1/boards/:boardId', () =>
      HttpResponse.json(
        detail(capabilities, archivedAt, archived ?? archivedAt !== null),
      ),
    ),
    http.get('*/v1/boards/:boardId/groups', () => page(groups)),
    http.get('*/v1/boards/:boardId/columns', () => page(columns)),
    http.get('*/v1/boards/:boardId/people', () => page(people)),
    http.get('*/v1/boards/:boardId/items', ({ request }) => {
      requests.push(request.url);
      const query = new URL(request.url).searchParams;
      const groupId = query.get('groupId')!;
      const cursor = query.get('cursor');
      return page(items(groupId, cursor), next(groupId, cursor));
    }),
  );
  return requests;
}
const region = (name: string) => screen.findByRole('region', { name });

it('lists workspaces with links to their boards', async () => {
  server.use(
    session(),
    http.get('*/v1/workspaces', () =>
      page([
        workspace(ids.workspace, 'Grupo GAB'),
        workspace(ids.otherWorkspace, 'Agrícola'),
      ]),
    ),
    http.get('*/v1/boards', ({ request }) =>
      new URL(request.url).searchParams.get('workspaceId') === ids.workspace
        ? page([board(ids.board, 'Departamento de sistemas')])
        : page([]),
    ),
  );
  open('/');
  const link = await screen.findByRole('link', {
    name: 'Departamento de sistemas',
  });
  expect(link.getAttribute('href')).toBe('/boards/' + ids.board);
  const empty = await region('Agrícola');
  await within(empty).findByText('Este espacio de trabajo no tiene tableros.');
  expect(screen.queryByText('Aún no tiene proyectos asignados.')).toBeNull();
});

it('keeps the empty home when the user has no workspaces', async () => {
  server.use(
    session(),
    http.get('*/v1/workspaces', () => page([])),
  );
  open('/');
  await screen.findByText('Aún no tiene proyectos asignados.');
});

it('renders groups, column headers and formatted cells', async () => {
  boardHandlers({
    groups: [group(ids.todo, 'Pendientes'), group(ids.done, 'Hecho', 'b')],
    items: (groupId) =>
      groupId === ids.todo
        ? [
            item(1, 'Configurar red', ids.todo, {
              [ids.text]: 'REQ-7',
              [ids.notes]: 'Revisar el cableado del segundo piso',
              [ids.status]: { labelId: 'done' },
              [ids.people]: { userIds: [owner, 'b'.repeat(32)] },
              [ids.date]: { date: '2026-12-07' },
              [ids.number]: { number: 12345.5 },
              [ids.dropdown]: { optionIds: ['high', 'urgent'] },
            }),
          ]
        : [],
  });
  open('/boards/' + ids.board);
  await screen.findByRole('heading', { name: 'Departamento de sistemas' });
  screen.getByText('Solicitudes internas');
  const todo = await region('Pendientes');
  const table = await within(todo).findByRole('table', { name: 'Pendientes' });
  expect(
    within(table)
      .getAllByRole('columnheader')
      .map((th) => th.textContent),
  ).toEqual([
    'Tarea',
    'Referencia',
    'Notas',
    'Estado',
    'Responsable',
    'Fecha',
    'Costo',
    'Prioridad',
    'Archivos',
  ]);
  const cells = within(within(table).getAllByRole('row')[1]!)
    .getAllByRole('cell')
    .map((td) => td.textContent);
  expect(cells).toEqual([
    'Configurar red',
    'REQ-7',
    'Revisar el cableado del segundo piso',
    'Listo',
    'Bruno Díaz, Usuario sin acceso',
    '7 dic 2026',
    '12.345,50 MXN',
    'Alta, Urgente',
    '—',
  ]);
  expect(
    within(table)
      .getByText('Revisar el cableado del segundo piso')
      .getAttribute('title'),
  ).toBe('Revisar el cableado del segundo piso');
  await within(await region('Hecho')).findByText('Este grupo no tiene tareas.');
});

it('shows an empty state for a board without groups', async () => {
  boardHandlers({ groups: [] });
  open('/boards/' + ids.board);
  await screen.findByText('Este tablero aún no tiene grupos.');
});

it('loads more items for one group only', async () => {
  const requests = boardHandlers({
    groups: [group(ids.todo, 'Pendientes'), group(ids.done, 'Hecho', 'b')],
    items: (groupId, cursor) =>
      groupId === ids.todo
        ? [item(cursor ? 2 : 1, cursor ? 'Segunda tarea' : 'Primera tarea')]
        : [item(3, 'Tarea cerrada', ids.done)],
    next: (groupId, cursor) =>
      groupId === ids.todo && !cursor ? 'page-2' : null,
  });
  open('/boards/' + ids.board);
  const todo = await region('Pendientes');
  await within(todo).findByText('Primera tarea');
  await within(await region('Hecho')).findByText('Tarea cerrada');
  expect(
    within(await region('Hecho')).queryByRole('button', { name: 'Cargar más' }),
  ).toBeNull();
  expect(requests).toHaveLength(2);
  fireEvent.click(within(todo).getByRole('button', { name: 'Cargar más' }));
  await within(todo).findByText('Segunda tarea');
  within(todo).getByText('Primera tarea');
  expect(requests).toHaveLength(3);
  const last = new URL(requests[2]!).searchParams;
  expect(last.get('groupId')).toBe(ids.todo);
  expect(last.get('cursor')).toBe('page-2');
  expect(last.get('limit')).toBe('50');
  expect(within(todo).queryByRole('button', { name: 'Cargar más' })).toBeNull();
});

it('adds tasks with one idempotency key per action', async () => {
  const created: string[] = [];
  const keys: (string | null)[] = [];
  let attempts = 0;
  boardHandlers({
    items: () => created.map((name, n) => item(n + 1, name)),
  });
  server.use(
    http.post('*/v1/boards/:boardId/items', async ({ request }) => {
      keys.push(request.headers.get(IDEMPOTENCY_KEY_HEADER));
      const body = (await request.json()) as { name: string; groupId: string };
      expect(body).toEqual({ name: body.name, groupId: ids.todo });
      if (++attempts === 1)
        return HttpResponse.json({ code: 'INTERNAL_ERROR' }, { status: 500 });
      created.push(body.name);
      return HttpResponse.json(item(created.length, body.name), {
        status: 201,
      });
    }),
  );
  open('/boards/' + ids.board);
  const todo = await region('Pendientes');
  const input = await within(todo).findByLabelText('Nueva tarea');
  fireEvent.change(input, { target: { value: 'Instalar impresora' } });
  fireEvent.click(within(todo).getByRole('button', { name: 'Agregar tarea' }));
  await within(todo).findByRole('alert');
  expect((input as HTMLInputElement).value).toBe('Instalar impresora');
  fireEvent.click(within(todo).getByRole('button', { name: 'Agregar tarea' }));
  await within(todo).findByText('Instalar impresora', { selector: 'td' });
  await waitFor(() => expect((input as HTMLInputElement).value).toBe(''));
  fireEvent.change(input, { target: { value: 'Renovar licencias' } });
  fireEvent.click(within(todo).getByRole('button', { name: 'Agregar tarea' }));
  await within(todo).findByText('Renovar licencias', { selector: 'td' });
  expect(keys).toHaveLength(3);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).toBeTruthy();
  expect(keys[2]).not.toBe(keys[0]);
});

it('adds a group for editors', async () => {
  const groups = [group(ids.todo, 'Pendientes')];
  const keys: (string | null)[] = [];
  boardHandlers();
  server.use(
    http.get('*/v1/boards/:boardId/groups', () => page(groups)),
    http.post('*/v1/boards/:boardId/groups', async ({ request }) => {
      keys.push(request.headers.get(IDEMPOTENCY_KEY_HEADER));
      const { name } = (await request.json()) as { name: string };
      const created = group(ids.done, name, 'b');
      groups.push(created);
      return HttpResponse.json(created, { status: 201 });
    }),
  );
  open('/boards/' + ids.board);
  fireEvent.change(await screen.findByLabelText('Nuevo grupo'), {
    target: { value: 'En revisión' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Agregar grupo' }));
  await region('En revisión');
  expect(keys).toHaveLength(1);
  expect(keys[0]).toBeTruthy();
});

it('hides create forms from viewers', async () => {
  boardHandlers({ capabilities: ['board.view'] });
  open('/boards/' + ids.board);
  await within(await region('Pendientes')).findByText(
    'Este grupo no tiene tareas.',
  );
  expect(screen.queryByLabelText('Nueva tarea')).toBeNull();
  expect(screen.queryByLabelText('Nuevo grupo')).toBeNull();
});

it('explains a missing board', async () => {
  server.use(
    session(),
    http.get('*/v1/boards/:boardId', () =>
      HttpResponse.json({ code: 'NOT_FOUND' }, { status: 404 }),
    ),
  );
  open('/boards/' + ids.board);
  await screen.findByText('No encontramos este tablero o no tiene acceso.');
  expect(
    screen.getByRole('link', { name: 'Volver al inicio' }).getAttribute('href'),
  ).toBe('/');
});

it('keeps a read-only view of an archived board for its owner', async () => {
  boardHandlers({
    capabilities: [...editor, 'board.archive', 'board.members.manage'],
    archivedAt: at,
  });
  open('/boards/' + ids.board);
  await within(await region('Pendientes')).findByText(
    'Este grupo no tiene tareas.',
  );
  screen.getByText('Este tablero está archivado; solo puede consultarlo.');
  expect(screen.queryByLabelText('Nueva tarea')).toBeNull();
  expect(screen.queryByLabelText('Nuevo grupo')).toBeNull();
});

it('keeps a board read-only when its workspace is archived', async () => {
  boardHandlers({
    capabilities: [...editor, 'board.archive', 'board.members.manage'],
    archived: true,
  });
  open('/boards/' + ids.board);
  await within(await region('Pendientes')).findByText(
    'Este grupo no tiene tareas.',
  );
  screen.getByText('Este tablero está archivado; solo puede consultarlo.');
  expect(screen.queryByLabelText('Nueva tarea')).toBeNull();
  expect(screen.queryByLabelText('Nuevo grupo')).toBeNull();
});

it.each(['groups', 'columns', 'people'])(
  'explains a board that becomes unavailable while loading its %s',
  async (part) => {
    boardHandlers();
    server.use(
      http.get('*/v1/boards/:boardId/' + part, () =>
        HttpResponse.json({ code: 'NOT_FOUND' }, { status: 404 }),
      ),
    );
    open('/boards/' + ids.board);
    await screen.findByText('No encontramos este tablero o no tiene acceso.');
    screen.getByRole('heading', { name: 'Tablero no disponible' });
  },
);

it('keeps the generic error for other failures of board data', async () => {
  boardHandlers();
  server.use(
    http.get('*/v1/boards/:boardId/columns', () =>
      HttpResponse.json({ code: 'INTERNAL_ERROR' }, { status: 500 }),
    ),
  );
  open('/boards/' + ids.board);
  await screen.findByRole('heading', { name: 'No se pudo cargar la página' });
  expect(screen.queryByText('Tablero no disponible')).toBeNull();
});

it('keeps loaded tasks when loading more fails, and retries', async () => {
  let fail = true;
  boardHandlers();
  server.use(
    http.get('*/v1/boards/:boardId/items', ({ request }) => {
      const cursor = new URL(request.url).searchParams.get('cursor');
      if (cursor && fail)
        return HttpResponse.json({ code: 'INTERNAL_ERROR' }, { status: 500 });
      return page(
        [item(cursor ? 2 : 1, cursor ? 'Segunda tarea' : 'Primera tarea')],
        cursor ? null : 'page-2',
      );
    }),
  );
  open('/boards/' + ids.board);
  const todo = await region('Pendientes');
  await within(todo).findByText('Primera tarea');
  fireEvent.click(within(todo).getByRole('button', { name: 'Cargar más' }));
  await within(todo).findByRole('alert');
  within(todo).getByText('Primera tarea');
  fail = false;
  fireEvent.click(within(todo).getByRole('button', { name: 'Cargar más' }));
  await within(todo).findByText('Segunda tarea');
  within(todo).getByText('Primera tarea');
  expect(within(todo).queryByRole('alert')).toBeNull();
});

it('locks the task field while it is being added', async () => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => (release = resolve));
  boardHandlers();
  server.use(
    http.post('*/v1/boards/:boardId/items', async ({ request }) => {
      const body = (await request.json()) as { name: string };
      await pending;
      return HttpResponse.json(item(1, body.name), { status: 201 });
    }),
  );
  open('/boards/' + ids.board);
  const todo = await region('Pendientes');
  const input = (await within(todo).findByLabelText(
    'Nueva tarea',
  )) as HTMLInputElement;
  fireEvent.change(input, { target: { value: 'Instalar impresora' } });
  fireEvent.click(within(todo).getByRole('button', { name: 'Agregar tarea' }));
  await within(todo).findByRole('button', { name: 'Procesando…' });
  expect(input.readOnly).toBe(true);
  release();
  await within(todo).findByRole('button', { name: 'Agregar tarea' });
  expect(input.value).toBe('');
  expect(input.readOnly).toBe(false);
});
