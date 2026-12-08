// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { open, setupScreens } from './support';
import {
  at,
  carla,
  editor,
  ids,
  owner,
  people,
  region,
  task,
  taskHandlers,
} from './board-fixtures';

setupScreens();

const of = (title: string) => title + ' de «Tarea 1»';
const roster = [...people, { id: carla, name: 'Carla Ruiz' }];
const valuePath = (columnId: string) =>
  '/v1/items/' + task + '/columns/' + columnId;

const columns: Record<string, string> = {
  Referencia: ids.text,
  Notas: ids.notes,
  Estado: ids.status,
  Responsable: ids.people,
  Fecha: ids.date,
  Costo: ids.number,
  Prioridad: ids.dropdown,
};

async function row() {
  const todo = await region('Pendientes');
  const table = await within(todo).findByRole('table', { name: 'Pendientes' });
  await within(table).findByText('Tarea 1');
  return within(table).getAllByRole('row')[1]!;
}
async function edit(title: string) {
  fireEvent.click(
    await within(await row()).findByRole('button', {
      name: 'Editar ' + of(title),
    }),
  );
}
const cellText = async (index: number) =>
  within(await row()).getAllByRole('cell')[index]!.textContent;

type Case = {
  title: string;
  index: number;
  values?: Record<string, unknown>;
  change: () => Promise<void>;
  body: unknown;
  shown: string;
};
const cases: Case[] = [
  {
    title: 'Referencia',
    index: 1,
    change: async () => {
      const input = await screen.findByLabelText(of('Referencia'));
      fireEvent.change(input, { target: { value: 'REQ-8' } });
      fireEvent.keyDown(input, { key: 'Enter' });
    },
    body: { value: 'REQ-8' },
    shown: 'REQ-8',
  },
  {
    title: 'Notas',
    index: 2,
    change: async () => {
      const input = await screen.findByLabelText(of('Notas'));
      expect(input.tagName).toBe('TEXTAREA');
      fireEvent.change(input, { target: { value: 'Línea uno\nLínea dos' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
    },
    body: { value: 'Línea uno\nLínea dos' },
    shown: 'Línea uno\nLínea dos',
  },
  {
    title: 'Estado',
    index: 3,
    change: async () => {
      fireEvent.change(await screen.findByLabelText(of('Estado')), {
        target: { value: 'done' },
      });
    },
    body: { value: { labelId: 'done' } },
    shown: 'Listo',
  },
  {
    title: 'Responsable',
    index: 4,
    change: async () => {
      const group = await screen.findByRole('group', {
        name: of('Responsable'),
      });
      fireEvent.click(within(group).getByLabelText('Bruno Díaz'));
      fireEvent.click(within(group).getByLabelText('Carla Ruiz'));
      fireEvent.click(within(group).getByRole('button', { name: 'Guardar' }));
    },
    body: { value: { userIds: [owner, carla] } },
    shown: 'Bruno Díaz, Carla Ruiz',
  },
  {
    title: 'Fecha',
    index: 5,
    change: async () => {
      const input = await screen.findByLabelText(of('Fecha'));
      expect(input.getAttribute('type')).toBe('date');
      fireEvent.change(input, { target: { value: '2026-12-24' } });
      fireEvent.keyDown(input, { key: 'Enter' });
    },
    body: { value: { date: '2026-12-24' } },
    shown: '24 dic 2026',
  },
  {
    title: 'Costo',
    index: 6,
    change: async () => {
      const input = await screen.findByLabelText(of('Costo'));
      expect(input.getAttribute('step')).toBe('0.01');
      fireEvent.change(input, { target: { value: '1500.25' } });
      fireEvent.blur(input);
    },
    body: { value: { number: 1500.25 } },
    shown: '1500,25 MXN',
  },
  {
    title: 'Prioridad',
    index: 7,
    values: { [ids.dropdown]: { optionIds: ['urgent'] } },
    change: async () => {
      const group = await screen.findByRole('group', {
        name: of('Prioridad'),
      });
      expect(
        (within(group).getByLabelText('Urgente') as HTMLInputElement).checked,
      ).toBe(true);
      fireEvent.click(within(group).getByLabelText('Alta'));
      fireEvent.keyDown(within(group).getByLabelText('Alta'), {
        key: 'Enter',
      });
    },
    body: { value: { optionIds: ['high', 'urgent'] } },
    shown: 'Alta, Urgente',
  },
];

it.each(cases)(
  'edits a $title cell inline',
  async ({ title, index, values, change, body, shown }) => {
    const { patches } = taskHandlers({ roster, values });
    open('/boards/' + ids.board);
    await edit(title);
    await change();
    await waitFor(async () => expect(await cellText(index)).toBe(shown));
    expect(patches).toEqual([{ path: valuePath(columns[title]!), body }]);
    // Back to the display button once saved.
    within(await row()).getByRole('button', { name: 'Editar ' + of(title) });
  },
);

it.each([
  {
    title: 'Estado',
    index: 3,
    values: { [ids.status]: { labelId: 'done' } },
    clear: async () =>
      fireEvent.change(await screen.findByLabelText(of('Estado')), {
        target: { value: '' },
      }),
  },
  {
    title: 'Referencia',
    index: 1,
    values: { [ids.text]: 'REQ-7' },
    clear: async () => {
      const input = await screen.findByLabelText(of('Referencia'));
      fireEvent.change(input, { target: { value: '   ' } });
      fireEvent.keyDown(input, { key: 'Enter' });
    },
  },
  {
    title: 'Fecha',
    index: 5,
    values: { [ids.date]: { date: '2026-12-07' } },
    clear: async () =>
      fireEvent.click(
        await screen.findByRole('button', { name: 'Borrar fecha' }),
      ),
  },
  {
    title: 'Responsable',
    index: 4,
    values: { [ids.people]: { userIds: [owner] } },
    clear: async () => {
      const group = await screen.findByRole('group', {
        name: of('Responsable'),
      });
      fireEvent.click(within(group).getByLabelText('Bruno Díaz'));
      fireEvent.click(within(group).getByRole('button', { name: 'Guardar' }));
    },
  },
])('clears a $title cell', async ({ title, index, values, clear }) => {
  const { patches } = taskHandlers({ values });
  open('/boards/' + ids.board);
  await waitFor(async () => expect(await cellText(index)).not.toBe('—'));
  await edit(title);
  await clear();
  await waitFor(async () => expect(await cellText(index)).toBe('—'));
  expect(patches).toEqual([
    { path: valuePath(columns[title]!), body: { value: null } },
  ]);
});

it('cancels an edit with Escape without saving', async () => {
  const { patches } = taskHandlers({ values: { [ids.text]: 'REQ-7' } });
  open('/boards/' + ids.board);
  await edit('Referencia');
  const input = await screen.findByLabelText(of('Referencia'));
  fireEvent.change(input, { target: { value: 'REQ-9' } });
  fireEvent.keyDown(input, { key: 'Escape' });
  await within(await row()).findByRole('button', {
    name: 'Editar ' + of('Referencia'),
  });
  expect(screen.queryByLabelText(of('Referencia'))).toBeNull();
  expect(await cellText(1)).toBe('REQ-7');
  expect(patches).toEqual([]);
});

it.each([
  { status: 400, code: 'VALIDATION_ERROR' },
  { status: 409, code: 'CONFLICT' },
])('keeps the editor open after a $status', async (fail) => {
  const { patches, state } = taskHandlers({ roster });
  state.fail = fail;
  open('/boards/' + ids.board);
  await edit('Responsable');
  const group = await screen.findByRole('group', { name: of('Responsable') });
  fireEvent.click(within(group).getByLabelText('Carla Ruiz'));
  fireEvent.click(within(group).getByRole('button', { name: 'Guardar' }));
  await within(group).findByRole('alert');
  expect(
    (within(group).getByLabelText('Carla Ruiz') as HTMLInputElement).checked,
  ).toBe(true);
  expect(patches).toHaveLength(1);
});

it('shows a saving state while the value is stored', async () => {
  taskHandlers();
  open('/boards/' + ids.board);
  await edit('Referencia');
  const input = (await screen.findByLabelText(
    of('Referencia'),
  )) as HTMLInputElement;
  fireEvent.change(input, { target: { value: 'REQ-8' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await screen.findByText('Guardando…');
  expect(input.readOnly).toBe(true);
  await waitFor(async () => expect(await cellText(1)).toBe('REQ-8'));
});

it('links the task name to its detail and keeps files read-only', async () => {
  taskHandlers();
  open('/boards/' + ids.board);
  const link = await within(await row()).findByRole('link', {
    name: 'Tarea 1',
  });
  expect(link.getAttribute('href')).toBe(
    '/boards/' + ids.board + '/items/' + task,
  );
  expect(
    within(await row()).queryByRole('button', {
      name: 'Editar ' + of('Archivos'),
    }),
  ).toBeNull();
});

it.each([
  { name: 'viewers', options: { capabilities: ['board.view'] } },
  {
    name: 'archived boards',
    options: { capabilities: editor, archivedAt: at },
  },
  {
    name: 'boards in an archived workspace',
    options: { capabilities: editor, archived: true },
  },
])('offers no inline editing to $name', async ({ options }) => {
  taskHandlers(options);
  open('/boards/' + ids.board);
  const cells = within(await row());
  cells.getByRole('link', { name: 'Tarea 1' });
  expect(cells.queryAllByRole('button')).toEqual([]);
});

it('closes an unchanged checklist without a request', async () => {
  // Stored in the reverse of the options order.
  const { patches } = taskHandlers({
    values: { [ids.dropdown]: { optionIds: ['urgent', 'high'] } },
  });
  open('/boards/' + ids.board);
  await edit('Prioridad');
  const group = await screen.findByRole('group', { name: of('Prioridad') });
  fireEvent.click(within(group).getByRole('button', { name: 'Guardar' }));
  await within(await row()).findByRole('button', {
    name: 'Editar ' + of('Prioridad'),
  });
  expect(screen.queryByRole('group', { name: of('Prioridad') })).toBeNull();
  expect(patches).toEqual([]);
});

it('returns focus to the cell after Escape', async () => {
  taskHandlers();
  open('/boards/' + ids.board);
  await edit('Referencia');
  const input = await screen.findByLabelText(of('Referencia'));
  expect(document.activeElement).toBe(input);
  fireEvent.keyDown(input, { key: 'Escape' });
  const button = await within(await row()).findByRole('button', {
    name: 'Editar ' + of('Referencia'),
  });
  await waitFor(() => expect(document.activeElement).toBe(button));
});

it('lets Tab move past an unchanged inline editor', async () => {
  const { patches } = taskHandlers();
  open('/boards/' + ids.board);
  await edit('Referencia');
  const input = await screen.findByLabelText(of('Referencia'));
  expect(document.activeElement).toBe(input);
  await userEvent.tab();
  const next = within(await row()).getByRole('button', {
    name: 'Editar ' + of('Notas'),
  });
  await within(await row()).findByRole('button', {
    name: 'Editar ' + of('Referencia'),
  });
  // Give a pending focus restore the chance to run.
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(document.activeElement).toBe(next);
  expect(patches).toEqual([]);
});
