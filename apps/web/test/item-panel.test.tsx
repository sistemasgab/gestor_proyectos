// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http } from 'msw';
import { open, server, setupScreens } from './support';
import {
  at,
  carla,
  ids,
  owner,
  page,
  people,
  region,
  task,
  taskHandlers,
  uuid,
} from './board-fixtures';

setupScreens();

const boardPath = '/boards/' + ids.board;
const taskPath = boardPath + '/items/' + task;
const panel = () => screen.findByRole('dialog', { name: 'Tarea 1' });

it('opens a task from a deep link over its board', async () => {
  taskHandlers({ values: { [ids.status]: { labelId: 'done' } } });
  open(taskPath);
  const dialog = await panel();
  // The board stays rendered under the panel.
  await screen.findByRole('heading', { name: 'Departamento de sistemas' });
  within(dialog).getByText('Pendientes');
  const status = (await within(dialog).findByLabelText(
    'Estado de «Tarea 1»',
  )) as HTMLSelectElement;
  expect(status.value).toBe('done');
  within(dialog).getByLabelText('Referencia de «Tarea 1»');
  within(dialog).getByRole('group', { name: 'Responsable de «Tarea 1»' });
  within(dialog).getByRole('heading', { name: 'Actividad' });
});

it('opens the panel from the task link', async () => {
  taskHandlers();
  const app = open(boardPath);
  fireEvent.click(
    await within(await region('Pendientes')).findByRole('link', {
      name: 'Tarea 1',
    }),
  );
  await panel();
  expect(app.router.state.location.pathname).toBe(taskPath);
});

it('saves a value from the panel', async () => {
  const { patches } = taskHandlers();
  open(taskPath);
  const dialog = await panel();
  const input = await within(dialog).findByLabelText('Referencia de «Tarea 1»');
  fireEvent.change(input, { target: { value: 'REQ-8' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() =>
    expect(
      (
        within(dialog).getByLabelText(
          'Referencia de «Tarea 1»',
        ) as HTMLInputElement
      ).value,
    ).toBe('REQ-8'),
  );
  expect(patches).toEqual([
    {
      path: '/v1/items/' + task + '/columns/' + ids.text,
      body: { value: 'REQ-8' },
    },
  ]);
  // The board row refreshes too.
  await within(await region('Pendientes')).findByText('REQ-8');
});

it('renames the task', async () => {
  const { patches } = taskHandlers();
  open(taskPath);
  const dialog = await panel();
  const name = await within(dialog).findByLabelText('Nombre de la tarea');
  expect((name as HTMLInputElement).value).toBe('Tarea 1');
  fireEvent.change(name, { target: { value: '  Tarea renombrada  ' } });
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Cambiar nombre' }),
  );
  await screen.findByRole('dialog', { name: 'Tarea renombrada' });
  expect(patches).toEqual([
    { path: '/v1/items/' + task, body: { name: 'Tarea renombrada' } },
  ]);
  await within(await region('Pendientes')).findByRole('link', {
    name: 'Tarea renombrada',
  });
});

it('rejects an empty name without a request', async () => {
  const { patches } = taskHandlers();
  open(taskPath);
  const dialog = await panel();
  fireEvent.change(await within(dialog).findByLabelText('Nombre de la tarea'), {
    target: { value: '   ' },
  });
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Cambiar nombre' }),
  );
  await within(dialog).findByText('Revise el campo «Nombre de la tarea».');
  expect(patches).toEqual([]);
});

it('archives the task and returns to the board', async () => {
  const { patches } = taskHandlers();
  const app = open(taskPath);
  const dialog = await panel();
  fireEvent.click(
    await within(dialog).findByRole('button', { name: 'Archivar tarea' }),
  );
  await waitFor(() =>
    expect(app.router.state.location.pathname).toBe(boardPath),
  );
  expect(patches).toEqual([
    { path: '/v1/items/' + task, body: { archived: true } },
  ]);
  await within(await region('Pendientes')).findByText(
    'Este grupo no tiene tareas.',
  );
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('keeps an archived task read-only', async () => {
  taskHandlers({ itemArchivedAt: at, values: { [ids.text]: 'REQ-7' } });
  open(taskPath);
  const dialog = await panel();
  await within(dialog).findByText('Esta tarea está archivada.');
  within(dialog).getByText('REQ-7');
  expect(within(dialog).queryByRole('textbox')).toBeNull();
  expect(within(dialog).queryByRole('combobox')).toBeNull();
  expect(
    within(dialog).queryByRole('button', { name: 'Archivar tarea' }),
  ).toBeNull();
});

it.each([
  { name: 'viewers', options: { capabilities: ['board.view'] } },
  { name: 'archived boards', options: { archivedAt: at } },
])('shows values without editors to $name', async ({ options }) => {
  taskHandlers({ ...options, values: { [ids.text]: 'REQ-7' } });
  open(taskPath);
  const dialog = await panel();
  await within(dialog).findByText('REQ-7');
  expect(within(dialog).queryByRole('textbox')).toBeNull();
  expect(within(dialog).queryByLabelText('Nombre de la tarea')).toBeNull();
  expect(
    within(dialog).queryByRole('button', { name: 'Archivar tarea' }),
  ).toBeNull();
});

it.each([
  { name: 'a missing task', path: boardPath + '/items/' + uuid(999) },
  { name: 'a task of another board', path: taskPath, boardId: ids.otherBoard },
])('explains $name', async ({ path, boardId }) => {
  taskHandlers({ boardId });
  const app = open(path);
  const dialog = await screen.findByRole('dialog', {
    name: 'Tarea no disponible',
  });
  within(dialog).getByText('No encontramos esta tarea o no tiene acceso.');
  expect(within(dialog).queryByLabelText('Nombre de la tarea')).toBeNull();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cerrar' }));
  await waitFor(() =>
    expect(app.router.state.location.pathname).toBe(boardPath),
  );
});

it('closes with "Cerrar" or Escape', async () => {
  taskHandlers();
  const app = open(taskPath);
  fireEvent.click(
    await within(await panel()).findByRole('button', { name: 'Cerrar' }),
  );
  await waitFor(() =>
    expect(app.router.state.location.pathname).toBe(boardPath),
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  await app.router.navigate({ to: taskPath });
  fireEvent.keyDown(await panel(), { key: 'Escape' });
  await waitFor(() =>
    expect(app.router.state.location.pathname).toBe(boardPath),
  );
});

it('lets Escape revert a changed field before closing', async () => {
  const { patches } = taskHandlers({ values: { [ids.text]: 'REQ-7' } });
  const app = open(taskPath);
  const dialog = await panel();
  const input = (await within(dialog).findByLabelText(
    'Referencia de «Tarea 1»',
  )) as HTMLInputElement;
  fireEvent.change(input, { target: { value: 'REQ-9' } });
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(input.value).toBe('REQ-7');
  expect(app.router.state.location.pathname).toBe(taskPath);
  fireEvent.keyDown(input, { key: 'Escape' });
  await waitFor(() =>
    expect(app.router.state.location.pathname).toBe(boardPath),
  );
  expect(patches).toEqual([]);
});

const entry = (
  n: number,
  action: string,
  metadata: object | null = null,
  actorId = owner,
) => ({
  id: uuid(500 + n),
  actorId,
  entityType: 'item',
  entityId: task,
  createdAt: at,
  action,
  metadata,
});

it('describes the activity with names and loads more', async () => {
  taskHandlers({ roster: [...people, { id: carla, name: 'Carla Ruiz' }] });
  const cursors: (string | null)[] = [];
  server.use(
    http.get('*/v1/items/:itemId/activity', ({ request }) => {
      const cursor = new URL(request.url).searchParams.get('cursor');
      cursors.push(cursor);
      return cursor
        ? page([entry(9, 'item.created')])
        : page(
            [
              entry(1, 'item.value_set', { columnId: ids.status }, carla),
              entry(2, 'item.value_cleared', { columnId: ids.date }),
              entry(3, 'item.renamed', null, 'd'.repeat(32)),
              entry(4, 'item.moved', {
                fromGroupId: ids.todo,
                toGroupId: ids.done,
              }),
              entry(5, 'item.archived'),
              entry(6, 'item.restored'),
              entry(7, 'comment.created', { commentId: uuid(600) }),
              entry(8, 'file.added', { fileId: uuid(601) }),
              entry(10, 'file.removed', { fileId: uuid(601) }),
            ],
            'next-page',
          );
    }),
  );
  open(taskPath);
  const dialog = await panel();
  const feed = await within(dialog).findByRole('region', { name: 'Actividad' });
  await within(feed).findByText(/Carla Ruiz actualizó «Estado»/);
  const lines = within(feed)
    .getAllByRole('listitem')
    .map((li) => li.textContent?.split(' · ')[0]);
  expect(lines).toEqual([
    'Carla Ruiz actualizó «Estado»',
    'Bruno Díaz borró «Fecha»',
    'Usuario sin acceso renombró la tarea',
    'Bruno Díaz movió la tarea de grupo',
    'Bruno Díaz archivó la tarea',
    'Bruno Díaz restauró la tarea',
    'Bruno Díaz comentó',
    'Bruno Díaz agregó un archivo',
    'Bruno Díaz quitó un archivo',
  ]);
  fireEvent.click(within(feed).getByRole('button', { name: 'Cargar más' }));
  await within(feed).findByText(/Bruno Díaz creó la tarea/);
  expect(cursors).toEqual([null, 'next-page']);
  expect(within(feed).queryByRole('button', { name: 'Cargar más' })).toBeNull();
});
