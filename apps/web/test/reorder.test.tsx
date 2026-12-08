// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { open, setupScreens } from './support';
import {
  boardHandlers,
  group,
  ids,
  item,
  moveHandlers,
  region,
  task,
  taskHandlers,
  uuid,
} from './board-fixtures';

setupScreens();

const boardPath = '/boards/' + ids.board;

// jsdom has no layout, so every rect is empty and dnd-kit's keyboard sensor
// finds nothing to move over. Rows and groups get distinct vertical boxes in
// document order instead; other elements keep the empty rect.
beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: Element) {
      const rows = [...document.querySelectorAll('tbody tr')];
      const groups = [...document.querySelectorAll('section.group')];
      const box = (top: number, height: number) =>
        ({
          x: 0,
          y: top,
          top,
          left: 0,
          width: 600,
          height,
          right: 600,
          bottom: top + height,
          toJSON: () => ({}),
        }) as DOMRect;
      if (rows.includes(this)) return box(100 + rows.indexOf(this) * 50, 40);
      if (groups.includes(this)) return box(groups.indexOf(this) * 1000, 900);
      return box(0, 0);
    },
  );
});

// The keyboard sensor listens on the document after a tick.
const tick = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
async function drag(handle: HTMLElement, keys: string[]) {
  handle.focus();
  fireEvent.keyDown(handle, { code: 'Space', key: ' ' });
  await tick();
  for (const code of keys) {
    fireEvent.keyDown(handle, { code, key: code });
    await tick();
  }
  fireEvent.keyDown(handle, { code: 'Space', key: ' ' });
  await tick();
}
const names = async (groupName: string) =>
  within(await region(groupName))
    .getAllByRole('link')
    .map((link) => link.textContent);
const handle = (name: string) => screen.findByRole('button', { name });

it('moves a task down by keyboard with one anchor', async () => {
  const { patches } = moveHandlers();
  open(boardPath);
  await drag(await handle('Mover «Tarea 1»'), ['ArrowDown']);
  await waitFor(() =>
    expect(patches).toEqual([
      {
        path: '/v1/items/' + uuid(101),
        body: { placement: { afterId: uuid(102) } },
      },
    ]),
  );
  expect(await names('Pendientes')).toEqual(['Tarea 2', 'Tarea 1', 'Tarea 3']);
  screen.getByText('Soltó la tarea «Tarea 1» sobre «Tarea 2».');
});

it('moves a task to the top before the first visible task', async () => {
  const { patches } = moveHandlers();
  open(boardPath);
  await drag(await handle('Mover «Tarea 3»'), ['ArrowUp', 'ArrowUp']);
  await waitFor(() =>
    expect(patches.map((p) => p.body)).toEqual([
      { placement: { beforeId: uuid(101) } },
    ]),
  );
  await waitFor(async () =>
    expect(await names('Pendientes')).toEqual([
      'Tarea 3',
      'Tarea 1',
      'Tarea 2',
    ]),
  );
});

it('rolls back the order and explains a failed move', async () => {
  const { patches, state } = moveHandlers();
  state.fail = { status: 409, code: 'CONFLICT' };
  open(boardPath);
  await drag(await handle('Mover «Tarea 1»'), ['ArrowDown']);
  await screen.findByText('No se pudo mover la tarea.');
  expect(patches).toHaveLength(1);
  expect(await names('Pendientes')).toEqual(['Tarea 1', 'Tarea 2', 'Tarea 3']);
});

it('reorders groups with one anchor', async () => {
  const { patches } = moveHandlers();
  open(boardPath);
  await drag(await handle('Mover grupo «Hecho»'), ['ArrowUp']);
  await waitFor(() =>
    expect(patches).toEqual([
      {
        path: '/v1/groups/' + ids.done,
        body: { placement: { beforeId: ids.todo } },
      },
    ]),
  );
  await waitFor(() =>
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent),
    ).toEqual(['Hecho', 'Pendientes']),
  );
});

it('rolls back a failed group move', async () => {
  const { state } = moveHandlers();
  state.fail = { status: 403, code: 'FORBIDDEN' };
  open(boardPath);
  await drag(await handle('Mover grupo «Hecho»'), ['ArrowUp']);
  await screen.findByText('No se pudo mover el grupo.');
  expect(
    screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent),
  ).toEqual(['Pendientes', 'Hecho']);
});

it('moves a task to another group from the panel', async () => {
  const { patches } = taskHandlers({
    groups: [group(ids.todo, 'Pendientes'), group(ids.done, 'Hecho', 'b')],
  });
  open(boardPath + '/items/' + task);
  const dialog = await screen.findByRole('dialog', { name: 'Tarea 1' });
  const select = (await within(dialog).findByLabelText(
    'Mover a grupo',
  )) as HTMLSelectElement;
  expect(select.value).toBe(ids.todo);
  fireEvent.change(select, { target: { value: ids.done } });
  await waitFor(() =>
    expect(patches.map((p) => p.body)).toEqual([{ groupId: ids.done }]),
  );
  // Both groups refetch: the task leaves "Pendientes" and shows in "Hecho".
  await within(await region('Hecho')).findByRole('link', { name: 'Tarea 1' });
  await within(await region('Pendientes')).findByText(
    'Este grupo no tiene tareas.',
  );
  await waitFor(() => expect(select.value).toBe(ids.done));
});

it('hides handles and the group select from viewers', async () => {
  taskHandlers({ capabilities: ['board.view'] });
  open(boardPath + '/items/' + task);
  const dialog = await screen.findByRole('dialog', { name: 'Tarea 1' });
  await within(await region('Pendientes')).findByRole('link', {
    name: 'Tarea 1',
  });
  expect(screen.queryByRole('button', { name: /^Mover/ })).toBeNull();
  expect(within(dialog).queryByLabelText('Mover a grupo')).toBeNull();
  within(dialog).getByText('Pendientes');
});

it('hides handles on an archived board', async () => {
  boardHandlers({
    archivedAt: '2026-12-02T10:00:00.000Z',
    items: () => [item(1, 'Tarea 1')],
  });
  open(boardPath);
  await within(await region('Pendientes')).findByRole('link', {
    name: 'Tarea 1',
  });
  expect(screen.queryByRole('button', { name: /^Mover/ })).toBeNull();
});

it('still opens a task from its link next to the handle', async () => {
  moveHandlers();
  taskHandlers();
  const app = open(boardPath);
  await handle('Mover «Tarea 1»');
  fireEvent.click(
    within(await region('Pendientes')).getByRole('link', { name: 'Tarea 1' }),
  );
  await screen.findByRole('dialog', { name: 'Tarea 1' });
  expect(app.router.state.location.pathname).toBe(boardPath + '/items/' + task);
});
