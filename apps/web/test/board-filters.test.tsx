// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { click, fill, open, setupScreens } from './support';
import {
  boardHandlers,
  group,
  ids,
  item,
  region,
  task,
  taskHandlers,
} from './board-fixtures';

setupScreens();
afterEach(() => {
  try {
    localStorage.clear();
  } catch {
    // Some tests make storage throw.
  }
});

const boardPath = '/boards/' + ids.board;
const withSearch = (search: Record<string, string>) =>
  boardPath + '?' + new URLSearchParams(search).toString();
const params = (url: string) => new URL(url).searchParams;
const lastFilter = (requests: string[]) => {
  const raw = params(requests.at(-1)!).get('filter');
  return raw === null ? null : (JSON.parse(raw) as unknown);
};
const toolbar = () =>
  screen.findByRole('search', { name: 'Buscar y filtrar tareas' });

// Adds one clause through the builder; `value` fills the per-type editor.
async function addFilter(column: string, op: string, value?: () => unknown) {
  const bar = await toolbar();
  // The builder lives in the filter panel, which opens on a new clause when
  // there are no filters yet.
  const toggle = within(bar).getByRole('button', { name: /^Filtrar/ });
  if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle);
  if (!within(bar).queryByLabelText('Columna'))
    fireEvent.click(
      within(bar).getByRole('button', { name: 'Agregar filtro' }),
    );
  fireEvent.change(await within(bar).findByLabelText('Columna'), {
    target: { value: column },
  });
  fireEvent.change(within(bar).getByLabelText('Condición'), {
    target: { value: op },
  });
  await value?.();
  fireEvent.click(within(bar).getByRole('button', { name: 'Aplicar filtro' }));
}
const check = async (name: string) =>
  fireEvent.click(
    await within(await toolbar()).findByRole('checkbox', { name }),
  );

it('sends the debounced search and keeps it in the URL', async () => {
  const requests = boardHandlers();
  const app = open(boardPath);
  await fill('Buscar tareas', 'red');
  await waitFor(() => expect(params(requests.at(-1)!).get('q')).toBe('red'));
  expect(app.router.state.location.search).toMatchObject({ q: 'red' });
});

it('pre-fills the search from the URL and requests with it', async () => {
  const requests = boardHandlers();
  open(withSearch({ q: 'x' }));
  expect(
    ((await screen.findByLabelText('Buscar tareas')) as HTMLInputElement).value,
  ).toBe('x');
  await waitFor(() => expect(requests.length).toBeGreaterThan(0));
  expect(requests.every((url) => params(url).get('q') === 'x')).toBe(true);
});

it('builds AND filters per column type with readable chips', async () => {
  const requests = boardHandlers();
  const app = open(boardPath);
  await region('Pendientes');

  await addFilter(ids.status, 'any_of', () => check('Listo'));
  await waitFor(() =>
    expect(lastFilter(requests)).toEqual([
      { columnId: ids.status, op: 'any_of', value: ['done'] },
    ]),
  );
  const bar = await toolbar();
  within(bar).getByText('Estado es cualquiera de: Listo');

  await addFilter(ids.people, 'any_of', () => check('Yo'));
  await addFilter(ids.date, 'before', () => fill('Valor', '2026-12-07'));
  await addFilter(ids.number, 'gt', () => fill('Valor', '100'));
  await addFilter(ids.text, 'is_empty');
  const expected = [
    { columnId: ids.status, op: 'any_of', value: ['done'] },
    { columnId: ids.people, op: 'any_of', value: ['me'] },
    { columnId: ids.date, op: 'before', value: '2026-12-07' },
    { columnId: ids.number, op: 'gt', value: 100 },
    { columnId: ids.text, op: 'is_empty' },
  ];
  await waitFor(() => expect(lastFilter(requests)).toEqual(expected));
  expect(app.router.state.location.search).toMatchObject({ filter: expected });
  within(bar).getByText('Responsable es cualquiera de: Yo');
  within(bar).getByText(/^Fecha antes del /);
  within(bar).getByText('Costo mayor que 100');
  within(bar).getByText('Referencia está vacío');

  fireEvent.click(
    within(bar).getByRole('button', {
      name: 'Quitar filtro «Estado es cualquiera de: Listo»',
    }),
  );
  await waitFor(() => expect(lastFilter(requests)).toEqual(expected.slice(1)));
  expect(within(bar).queryByText('Estado es cualquiera de: Listo')).toBeNull();

  fireEvent.click(within(bar).getByRole('button', { name: 'Quitar filtros' }));
  await waitFor(() => expect(lastFilter(requests)).toBeNull());
  expect(app.router.state.location.search).not.toHaveProperty('filter');
  expect(within(bar).queryByText('Costo mayor que 100')).toBeNull();
});

it('limits the builder to 10 clauses', async () => {
  boardHandlers();
  const clause = { columnId: ids.text, op: 'is_empty' };
  open(withSearch({ filter: JSON.stringify(Array(10).fill(clause)) }));
  const bar = await toolbar();
  expect(
    (
      within(bar).getByRole('button', {
        name: 'Agregar filtro',
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  within(bar).getByText('Máximo 10 filtros.');
});

it('counts the active filters on the toggle and lists them in the panel', async () => {
  const requests = boardHandlers();
  open(boardPath);
  const bar = await toolbar();
  const toggle = within(bar).getByRole('button', { name: 'Filtrar' });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(toggle.classList.contains('selected')).toBe(false);
  expect(within(bar).queryByRole('group', { name: 'Filtros' })).toBeNull();

  fireEvent.click(toggle);
  const panel = within(bar).getByRole('group', { name: 'Filtros' });
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(toggle.getAttribute('aria-controls')).toBe(panel.id);
  expect(toggle.classList.contains('selected')).toBe(true);
  within(panel).getByText('0 de 10 filtros');
  // With nothing to list, the panel starts on a new clause.
  within(panel).getByRole('form', { name: 'Nuevo filtro' });

  await addFilter(ids.status, 'any_of', () => check('Listo'));
  await addFilter(ids.text, 'is_empty');
  await within(panel).findByText('2 de 10 filtros');
  const active = within(bar).getByRole('button', {
    name: 'Filtrar, 2 filtros activos',
  });
  expect(active.textContent).toBe('Filtrar / 2, 2 filtros activos');
  const rows = within(
    within(panel).getByRole('list', { name: 'Filtros activos' }),
  ).getAllByRole('listitem');
  expect(rows.map((row) => row.firstElementChild!.textContent)).toEqual([
    'Donde',
    'Y',
  ]);
  // A status value keeps its label color, with readable text.
  const chip = within(rows[0]!).getByText('Listo', {
    selector: '.filter-value',
  });
  expect(chip.style.getPropertyValue('--fill')).toBe('#00c875');
  expect(chip.style.getPropertyValue('--fill-ink')).toBe('#172a24');

  // Closing the panel keeps the filters and the selected state.
  fireEvent.click(active);
  expect(within(bar).queryByRole('group', { name: 'Filtros' })).toBeNull();
  expect(active.getAttribute('aria-expanded')).toBe('false');
  expect(active.classList.contains('selected')).toBe(true);
  // Let the filtered request land here; late, it would reach the next test.
  await waitFor(() => expect(lastFilter(requests)).toHaveLength(2));
});

it.each([
  { name: 'malformed JSON', filter: '[{' },
  { name: 'an unknown operator', filter: '[{"columnId":"x","op":"bogus"}]' },
])('ignores a URL filter with $name', async ({ filter }) => {
  const requests = boardHandlers();
  open(withSearch({ filter }));
  await region('Pendientes');
  await screen.findByText('Este grupo no tiene tareas.');
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.every((url) => !params(url).has('filter'))).toBe(true);
});

it('recovers from filters the API no longer accepts', async () => {
  const requests = boardHandlers({
    fail: (query) => (query.has('filter') ? 400 : null),
    items: (groupId) => (groupId === ids.todo ? [item(1, 'Tarea 1')] : []),
  });
  const app = open(
    withSearch({
      filter: JSON.stringify([{ columnId: ids.text, op: 'is_empty' }]),
    }),
  );
  const alert = await screen.findByRole('alert');
  within(alert).getByText('Algunos filtros ya no son válidos.');
  fireEvent.click(
    within(alert).getByRole('button', { name: 'Quitar filtros' }),
  );
  await screen.findByRole('link', { name: 'Tarea 1' });
  expect(screen.queryByText('Algunos filtros ya no son válidos.')).toBeNull();
  expect(lastFilter(requests)).toBeNull();
  expect(app.router.state.location.search).not.toHaveProperty('filter');
});

it('explains an empty group under active filters', async () => {
  boardHandlers();
  open(withSearch({ q: 'nada' }));
  const todo = await region('Pendientes');
  await within(todo).findByText('Ninguna tarea coincide con los filtros.');
  expect(within(todo).queryByText('Este grupo no tiene tareas.')).toBeNull();
});

it('keeps the search and filters through the item panel', async () => {
  taskHandlers();
  const filter = [{ columnId: ids.text, op: 'is_empty' as const }];
  const app = open(withSearch({ q: 'tarea', filter: JSON.stringify(filter) }));
  const link = await screen.findByRole('link', { name: 'Tarea 1' });
  const href = new URL(link.getAttribute('href')!, 'http://x');
  expect(href.pathname).toBe(boardPath + '/items/' + task);
  expect(href.searchParams.get('q')).toBe('tarea');
  expect(JSON.parse(href.searchParams.get('filter')!)).toEqual(filter);
  fireEvent.click(link);
  const dialog = await screen.findByRole('dialog', { name: 'Tarea 1' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cerrar' }));
  await waitFor(() =>
    expect(app.router.state.location.pathname).toBe(boardPath),
  );
  expect(app.router.state.location.search).toEqual({ q: 'tarea', filter });
});

it('drops a search still being typed when filters are cleared', async () => {
  boardHandlers();
  const filter = [{ columnId: ids.text, op: 'is_empty' as const }];
  const app = open(withSearch({ filter: JSON.stringify(filter) }));
  await region('Pendientes');
  await fill('Buscar tareas', 'red');
  fireEvent.click(
    within(await toolbar()).getByRole('button', { name: 'Quitar filtros' }),
  );
  // Longer than the search pause.
  await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
  expect(app.router.state.location.search).toEqual({});
  expect(
    ((await screen.findByLabelText('Buscar tareas')) as HTMLInputElement).value,
  ).toBe('');
});

const twoGroups = () =>
  boardHandlers({
    groups: [group(ids.todo, 'Pendientes'), group(ids.done, 'Hecho', 'b')],
    items: (groupId) =>
      groupId === ids.todo
        ? [item(1, 'Tarea 1')]
        : [item(2, 'Tarea 2', ids.done)],
  });
const fetchedFor = (requests: string[], groupId: string) =>
  requests.filter((url) => params(url).get('groupId') === groupId).length;

async function collapseTodo() {
  const todo = await region('Pendientes');
  await within(todo).findByRole('table', { name: 'Pendientes' });
  const toggle = within(todo).getByRole('button', {
    name: 'Contraer «Pendientes»',
  });
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(
    document.getElementById(toggle.getAttribute('aria-controls')!),
  ).not.toBeNull();
  fireEvent.click(toggle);
  const expand = within(todo).getByRole('button', {
    name: 'Expandir «Pendientes»',
  });
  expect(expand.getAttribute('aria-expanded')).toBe('false');
  expect(within(todo).queryByRole('table')).toBeNull();
  expect(
    within(todo).queryByRole('button', { name: 'Agregar tarea' }),
  ).toBeNull();
  return todo;
}

it('collapses a group, skips its fetch and remembers it per board', async () => {
  const requests = twoGroups();
  open(boardPath);
  await collapseTodo();
  // Per viewer: the signed-in user's id is part of the key.
  expect(localStorage.getItem('gab:collapsed:alice:' + ids.board)).toContain(
    ids.todo,
  );

  // A fresh app (new cache) restores the collapsed group without fetching it.
  cleanup();
  requests.length = 0;
  open(boardPath);
  const hecho = await region('Hecho');
  await within(hecho).findByRole('table', { name: 'Hecho' });
  const todo = await region('Pendientes');
  within(todo).getByRole('button', { name: 'Expandir «Pendientes»' });
  expect(fetchedFor(requests, ids.todo)).toBe(0);
  await click('Expandir «Pendientes»');
  await within(todo).findByRole('table', { name: 'Pendientes' });
  expect(fetchedFor(requests, ids.todo)).toBe(1);
});

it('collapses groups when storage is unavailable', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  twoGroups();
  open(boardPath);
  await collapseTodo();
  const todo = await region('Pendientes');
  await click('Expandir «Pendientes»');
  await within(todo).findByRole('table', { name: 'Pendientes' });
});
