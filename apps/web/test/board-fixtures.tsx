import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { server, session } from './support';

// Board fixtures shared by the board, editor and item panel tests.

export const at = '2026-12-01T10:00:00.000Z';
export const uuid = (n: number) =>
  '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
export const owner = 'a'.repeat(32);
export const ids = {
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
export const page = <T,>(items: T[], nextCursor: string | null = null) =>
  HttpResponse.json({ items, nextCursor });
export const workspace = (id: string, name: string) => ({
  id,
  name,
  createdAt: at,
  updatedAt: at,
  archivedAt: null,
});
export const board = (
  id: string,
  name: string,
  workspaceId = ids.workspace,
) => ({
  ...workspace(id, name),
  workspaceId,
  ownerId: owner,
  description: null,
  visibility: 'workspace',
});
export const editor = [
  'board.view',
  'group.write',
  'item.write',
  'value.write',
  'comment.write',
  'file.write',
];
export const detail = (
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
export const positioned = (id: string, position: string) => ({
  id,
  boardId: ids.board,
  position,
  createdAt: at,
  updatedAt: at,
  archivedAt: null as string | null,
});
export const group = (id: string, name: string, position = 'a') => ({
  ...positioned(id, position),
  name,
  color: '#579bfc',
});
export const column = (
  id: string,
  title: string,
  type: string,
  settings: object = {},
) => ({ ...positioned(id, id), title, type, settings });
export const columns = [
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
export const item = (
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
export const people = [{ id: owner, name: 'Bruno Díaz' }];
// A second board member for multi-select editors.
export const carla = 'c'.repeat(32);

export type PageOf<T> = (groupId: string, cursor: string | null) => T;
export function boardHandlers({
  capabilities = editor,
  archivedAt = null as string | null,
  archived = undefined as boolean | undefined,
  groups = [group(ids.todo, 'Pendientes')],
  items = (() => []) as PageOf<ReturnType<typeof item>[]>,
  next = (() => null) as PageOf<string | null>,
  roster = people,
  // Status to answer an items request with instead of a page (e.g. 400).
  fail = (() => null) as (query: URLSearchParams) => number | null,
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
    http.get('*/v1/boards/:boardId/people', () => page(roster)),
    // No files by default: files column cells and the item panel list them.
    http.get('*/v1/items/:itemId/files', () => page([])),
    http.get('*/v1/comments/:commentId/files', () => page([])),
    http.get('*/v1/boards/:boardId/items', ({ request }) => {
      requests.push(request.url);
      const query = new URL(request.url).searchParams;
      const status = fail(query);
      if (status)
        return HttpResponse.json({ code: 'VALIDATION_ERROR' }, { status });
      const groupId = query.get('groupId')!;
      const cursor = query.get('cursor');
      return page(items(groupId, cursor), next(groupId, cursor));
    }),
  );
  return requests;
}
export const region = (name: string) => screen.findByRole('region', { name });

export const task = uuid(101);
type Fail = { status: number; code: string } | null;
// One editable task ("Tarea 1", item 1 in "Pendientes") backed by mutable
// state, with the item, value and activity endpoints of the API.
export function taskHandlers({
  values = {} as Record<string, unknown>,
  itemArchivedAt = null as string | null,
  boardId = ids.board,
  ...options
}: Parameters<typeof boardHandlers>[0] & {
  values?: Record<string, unknown>;
  itemArchivedAt?: string | null;
  boardId?: string;
} = {}) {
  const state = {
    name: 'Tarea 1',
    groupId: ids.todo,
    values: { ...values },
    archivedAt: itemArchivedAt,
    fail: null as Fail,
  };
  const current = () => ({
    ...item(1, state.name, state.groupId, { ...state.values }),
    boardId,
    archivedAt: state.archivedAt,
  });
  const patches: { path: string; body: unknown }[] = [];
  boardHandlers({
    ...options,
    items: (groupId) =>
      groupId === state.groupId && !state.archivedAt ? [current()] : [],
  });
  const record = async (request: Request) => {
    const body = (await request.json()) as Record<string, unknown>;
    patches.push({ path: new URL(request.url).pathname, body });
    return body;
  };
  const failure = () =>
    state.fail &&
    HttpResponse.json({ code: state.fail.code }, { status: state.fail.status });
  server.use(
    http.get('*/v1/items/:itemId', ({ params }) =>
      params.itemId === task
        ? HttpResponse.json(current())
        : HttpResponse.json({ code: 'NOT_FOUND' }, { status: 404 }),
    ),
    http.get('*/v1/items/:itemId/activity', () => page([])),
    http.get('*/v1/items/:itemId/comments', () => page([])),
    http.patch(
      '*/v1/items/:itemId/columns/:columnId',
      async ({ request, params }) => {
        const body = await record(request);
        const failed = failure();
        if (failed) return failed;
        const columnId = params.columnId as string;
        if (body.value === null) {
          delete state.values[columnId];
          return new HttpResponse(null, { status: 204 });
        }
        state.values[columnId] = body.value;
        return HttpResponse.json({
          itemId: task,
          columnId,
          value: body.value,
          updatedById: owner,
          updatedAt: at,
        });
      },
    ),
    http.patch('*/v1/items/:itemId', async ({ request }) => {
      const body = await record(request);
      const failed = failure();
      if (failed) return failed;
      if (typeof body.name === 'string') state.name = body.name;
      if (typeof body.groupId === 'string') state.groupId = body.groupId;
      if (body.archived === true) state.archivedAt = at;
      const { values: _, ...updated } = current();
      void _;
      return HttpResponse.json(updated);
    }),
  );
  return { patches, state };
}

type Row = ReturnType<typeof item>;
// A board whose groups and items follow the moves the web sends: PATCH
// bodies are recorded, `fail` answers them with an error instead, and
// `gate` (when set) holds their responses until it resolves.
export function moveHandlers({
  groups: initialGroups = [
    group(ids.todo, 'Pendientes'),
    group(ids.done, 'Hecho', 'b'),
  ],
  rows = {
    [ids.todo]: [item(1, 'Tarea 1'), item(2, 'Tarea 2'), item(3, 'Tarea 3')],
  } as Record<string, Row[]>,
  ...options
}: Parameters<typeof boardHandlers>[0] & {
  rows?: Record<string, Row[]>;
} = {}) {
  const state = {
    groups: [...initialGroups],
    rows: Object.fromEntries(
      Object.entries(rows).map(([groupId, list]) => [groupId, [...list]]),
    ),
    fail: null as Fail,
    gate: null as Promise<void> | null,
  };
  const patches: { path: string; body: Record<string, unknown> }[] = [];
  const requests = boardHandlers({
    ...options,
    items: (groupId) => state.rows[groupId] ?? [],
  });
  // Mirrors the API's single-anchor placement; no anchor appends.
  function place<T extends { id: string }>(list: T[], row: T, body: unknown) {
    const { afterId, beforeId } =
      (body as { afterId?: string | null; beforeId?: string } | undefined) ??
      {};
    const at =
      afterId === null
        ? 0
        : afterId
          ? list.findIndex((r) => r.id === afterId) + 1
          : beforeId
            ? list.findIndex((r) => r.id === beforeId)
            : list.length;
    list.splice(at, 0, row);
  }
  server.use(
    http.get('*/v1/boards/:boardId/groups', () => page(state.groups)),
    http.patch('*/v1/items/:itemId', async ({ request, params }) => {
      const body = (await request.json()) as Record<string, unknown>;
      patches.push({ path: new URL(request.url).pathname, body });
      await state.gate;
      if (state.fail)
        return HttpResponse.json(
          { code: state.fail.code },
          { status: state.fail.status },
        );
      const from = Object.keys(state.rows).find((g) =>
        state.rows[g]!.some((r) => r.id === params.itemId),
      )!;
      const row = state.rows[from]!.find((r) => r.id === params.itemId)!;
      state.rows[from] = state.rows[from]!.filter((r) => r !== row);
      const to = (body.groupId as string | undefined) ?? from;
      const moved = { ...row, groupId: to };
      place((state.rows[to] ??= []), moved, body.placement);
      const { values: _, ...updated } = moved;
      void _;
      return HttpResponse.json(updated);
    }),
    http.patch('*/v1/groups/:groupId', async ({ request, params }) => {
      const body = (await request.json()) as Record<string, unknown>;
      patches.push({ path: new URL(request.url).pathname, body });
      await state.gate;
      if (state.fail)
        return HttpResponse.json(
          { code: state.fail.code },
          { status: state.fail.status },
        );
      const moved = state.groups.find((g) => g.id === params.groupId)!;
      state.groups = state.groups.filter((g) => g !== moved);
      place(state.groups, moved, body.placement);
      return HttpResponse.json(moved);
    }),
  );
  return { patches, state, requests };
}
