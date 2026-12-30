// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import {
  at,
  board,
  boardHandlers,
  column,
  editor,
  group,
  ids,
  item,
  owner,
  page,
  region,
  workspace,
} from './board-fixtures';
import { IDEMPOTENCY_KEY_HEADER } from '@gab/shared';
import { open, server, session, setupScreens } from './support';

setupScreens();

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
  // The sidebar links the same boards; this is the home list.
  const link = await within(await screen.findByRole('main')).findByRole(
    'link',
    { name: 'Departamento de sistemas' },
  );
  expect(link.getAttribute('href')).toBe('/boards/' + ids.board);
  const empty = await region('Agrícola');
  await within(empty).findByText('Este espacio de trabajo no tiene tableros.');
  expect(screen.queryByText('Aún no tiene proyectos asignados.')).toBeNull();
});

it('tabulates the boards of a workspace with their visibility', async () => {
  server.use(
    session(),
    http.get('*/v1/workspaces', () =>
      page([workspace(ids.workspace, 'Grupo GAB')]),
    ),
    http.get('*/v1/boards', () =>
      page([
        board(ids.board, 'Departamento de sistemas'),
        { ...board(ids.otherBoard, 'Auditorías'), visibility: 'private' },
      ]),
    ),
  );
  open('/');
  const table = await within(await screen.findByRole('main')).findByRole(
    'table',
    { name: 'Grupo GAB' },
  );
  expect(
    within(table)
      .getAllByRole('columnheader')
      .map((header) => header.textContent),
  ).toEqual(['Tablero', 'Visibilidad']);
  const visibility = (name: string) =>
    within(
      within(table).getByRole('link', { name }).closest('tr')!,
    ).getAllByRole('cell')[1]!.textContent;
  expect(visibility('Departamento de sistemas')).toBe('Empresa');
  expect(visibility('Auditorías')).toBe('Privado');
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
  await within(todo).findByText('Instalar impresora', { selector: 'td a' });
  await waitFor(() => expect((input as HTMLInputElement).value).toBe(''));
  fireEvent.change(input, { target: { value: 'Renovar licencias' } });
  fireEvent.click(within(todo).getByRole('button', { name: 'Agregar tarea' }));
  await within(todo).findByText('Renovar licencias', { selector: 'td a' });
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
  expect(screen.queryByRole('button', { name: 'Nueva tarea' })).toBeNull();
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

it('marks the only view as current without offering a control', async () => {
  boardHandlers();
  open('/boards/' + ids.board);
  const views = await screen.findByRole('list', { name: 'Vistas del tablero' });
  const items = within(views).getAllByRole('listitem');
  expect(items.map((li) => li.textContent)).toEqual(['Tabla principal']);
  expect(items[0]!.getAttribute('aria-current')).toBe('true');
  for (const role of ['button', 'tab', 'link'])
    expect(screen.queryByRole(role, { name: 'Tabla principal' })).toBeNull();
});

it('picks a text color that stays readable on a label color', async () => {
  const { readableOn } = await import('../src/cells');
  // Dark fills take white; light fills take the ink color.
  expect(readableOn('#c0392f')).toBe('#fff');
  expect(readableOn('#00c875')).toBe('#172a24');
  expect(readableOn('#FFF')).toBe('#172a24');
  // Mid tones where neither reaches 4.5:1 fall back to black.
  expect(readableOn('#e2445c')).toBe('#000');
  // Colors that cannot be measured are not used as a fill.
  expect(readableOn('tomato')).toBeUndefined();
});

it('fills status cells and shows people as initials', async () => {
  const cell = (color: string) =>
    column(ids.status, 'Estado', 'status', {
      labels: [{ id: 'done', name: 'Listo', color }],
    });
  let status = cell('#00c875');
  boardHandlers({
    items: () => [
      item(1, 'Configurar red', ids.todo, {
        [ids.status]: { labelId: 'done' },
        [ids.people]: { userIds: [owner] },
      }),
    ],
  });
  server.use(
    http.get('*/v1/boards/:boardId/columns', () =>
      page([status, column(ids.people, 'Responsable', 'people')]),
    ),
  );
  const app = open('/boards/' + ids.board);
  const table = await screen.findByRole('table', { name: 'Pendientes' });
  const fill = within(table).getByText('Listo').closest('.status')!;
  expect(fill.classList.contains('status-filled')).toBe(true);
  const style = (fill as HTMLElement).style;
  expect(style.getPropertyValue('--fill')).toBe('#00c875');
  expect(style.getPropertyValue('--fill-ink')).toBe('#172a24');
  const person = within(table).getByTitle('Bruno Díaz');
  expect(person.getAttribute('data-initials')).toBe('BD');
  expect(person.textContent).toBe('Bruno Díaz');

  // A color that cannot be measured keeps the plain swatch instead.
  status = cell('tomato');
  await app.client.invalidateQueries();
  await waitFor(() =>
    expect(
      within(table)
        .getByText('Listo')
        .closest('.status')!
        .classList.contains('status-filled'),
    ).toBe(false),
  );
});

it('titles each group with its count and a stable fallback color', async () => {
  boardHandlers({
    groups: [
      // Stored groups may carry no color.
      { ...group(ids.todo, 'Pendientes'), color: null as unknown as string },
      group(ids.done, 'Hecho', 'b'),
    ],
    items: (groupId) =>
      groupId === ids.todo ? [item(1, 'Tarea 1'), item(2, 'Tarea 2')] : [],
  });
  open('/boards/' + ids.board);
  const todo = await region('Pendientes');
  await within(todo).findByText('2 tareas');
  const done = await region('Hecho');
  await within(done).findByText('Sin tareas');
  expect(done.style.getPropertyValue('--group-color')).toBe('#579bfc');
  expect(todo.style.getPropertyValue('--group-color')).toMatch(
    /^#[0-9a-f]{6}$/,
  );
  // Not every group is empty, so the board is not.
  expect(screen.queryByText('Este tablero está vacío')).toBeNull();
});

it('teaches the next action on an empty board', async () => {
  boardHandlers();
  open('/boards/' + ids.board);
  await screen.findByText('Este tablero está vacío');
  screen.getByText(
    'Escriba su primera tarea en «Nueva tarea» y pulse «Agregar tarea».',
  );
});

it('focuses the first group task field from the toolbar', async () => {
  boardHandlers({
    groups: [group(ids.todo, 'Pendientes'), group(ids.done, 'Hecho', 'b')],
  });
  open('/boards/' + ids.board);
  const todo = await region('Pendientes');
  const input = await within(todo).findByLabelText('Nueva tarea');
  fireEvent.click(screen.getByRole('button', { name: 'Nueva tarea' }));
  expect(document.activeElement).toBe(input);

  // A collapsed first group is skipped; with every group collapsed the first
  // one is expanded.
  fireEvent.click(
    within(todo).getByRole('button', { name: 'Contraer «Pendientes»' }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Nueva tarea' }));
  const done = await region('Hecho');
  expect(document.activeElement).toBe(
    within(done).getByLabelText('Nueva tarea'),
  );
  fireEvent.click(
    within(done).getByRole('button', { name: 'Contraer «Hecho»' }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Nueva tarea' }));
  await waitFor(() =>
    expect(document.activeElement).toBe(
      within(todo).getByLabelText('Nueva tarea'),
    ),
  );
  localStorage.clear();
});
