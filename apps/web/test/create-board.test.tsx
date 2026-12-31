// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { IDEMPOTENCY_KEY_HEADER } from '@gab/shared';
import {
  board,
  boardHandlers,
  detail,
  group,
  ids,
  page,
  region,
  uuid,
  workspace,
} from './board-fixtures';
import { click, fill, open, server, session, setupScreens } from './support';

setupScreens();

type Post = { path: string; body: unknown; key: string | null };
type Fail = { status: number; code: string } | null;
const newBoard = uuid(50);

// A small API backed by mutable state: creates are recorded and show up in the
// next list, `fail` answers them with an error instead, and `gate` (when set)
// holds the board response until it resolves.
function setupApi({
  role = 'member',
  workspaces = [workspace(ids.workspace, 'Grupo GAB')],
  boards = [] as ReturnType<typeof board>[],
} = {}) {
  const state = {
    workspaces: [...workspaces],
    boards: [...boards],
    groups: [] as ReturnType<typeof group>[],
    fail: {} as { workspace?: Fail; board?: Fail; group?: Fail },
    gate: null as Promise<void> | null,
  };
  const posts: Post[] = [];
  const record = async (request: Request) => {
    const body = (await request.json()) as Record<string, unknown>;
    posts.push({
      path: new URL(request.url).pathname,
      body,
      key: request.headers.get(IDEMPOTENCY_KEY_HEADER),
    });
    return body;
  };
  const failure = (fail: Fail | undefined) =>
    fail && HttpResponse.json({ code: fail.code }, { status: fail.status });
  boardHandlers();
  server.use(
    session(role),
    http.get('*/v1/workspaces', () => page(state.workspaces)),
    http.post('*/v1/workspaces', async ({ request }) => {
      const body = await record(request);
      const failed = failure(state.fail.workspace);
      if (failed) return failed;
      const created = workspace(ids.otherWorkspace, body.name as string);
      state.workspaces.push(created);
      return HttpResponse.json(created, { status: 201 });
    }),
    http.get('*/v1/boards', ({ request }) => {
      const id = new URL(request.url).searchParams.get('workspaceId');
      return page(state.boards.filter((b) => b.workspaceId === id));
    }),
    http.post('*/v1/boards', async ({ request }) => {
      const body = await record(request);
      await state.gate;
      const failed = failure(state.fail.board);
      if (failed) return failed;
      const created = {
        ...board(newBoard, body.name as string, body.workspaceId as string),
        visibility: body.visibility as string,
      };
      state.boards.push(created);
      return HttpResponse.json(created, { status: 201 });
    }),
    http.get('*/v1/boards/:boardId', ({ params }) =>
      HttpResponse.json({
        ...detail(),
        ...state.boards.find((b) => b.id === params.boardId),
      }),
    ),
    http.get('*/v1/boards/:boardId/groups', () => page(state.groups)),
    http.post('*/v1/boards/:boardId/groups', async ({ request }) => {
      const body = await record(request);
      const failed = failure(state.fail.group);
      if (failed) return failed;
      const created = group(ids.todo, body.name as string);
      state.groups.push(created);
      return HttpResponse.json(created, { status: 201 });
    }),
  );
  return { state, posts };
}
type App = ReturnType<typeof open>;
// Waits for every list and board read, so no request outlives its test.
const idle = (app: App) =>
  waitFor(() => expect(app.client.isFetching()).toBe(0));
const sidebar = async () =>
  within(
    await screen.findByRole('navigation', { name: 'Navegación principal' }),
  );
const home = async () => within(await screen.findByRole('main'));
const createIn = 'Crear tablero en Grupo GAB';
const dialog = (name = 'Crear tablero') =>
  screen.findByRole('dialog', { name });
// Opens the dialog from the sidebar, with the lists already loaded.
async function openFromSidebar(app: App) {
  const opener = await (
    await sidebar()
  ).findByRole('button', { name: createIn });
  await idle(app);
  fireEvent.click(opener);
  await dialog();
  return opener;
}
const submit = (name = 'Crear tablero') =>
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name }),
  );
const boardName = 'Nombre del tablero';
const workspaceName = 'Nombre del espacio de trabajo';
const createWorkspace = 'Crear espacio de trabajo';

it('creates a private board with a first group and opens it', async () => {
  const { posts } = setupApi();
  const app = open('/');
  await openFromSidebar(app);
  const radio = (name: RegExp) =>
    screen.getByRole<HTMLInputElement>('radio', { name });
  expect(radio(/^Privado/).checked).toBe(true);
  expect(radio(/^Empresa/).checked).toBe(false);
  await fill(boardName, '  Compras ');
  submit();
  await screen.findByRole('heading', { name: 'Compras', level: 1 });
  await region('Grupo nuevo');
  expect(app.router.state.location.pathname).toBe('/boards/' + newBoard);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(posts).toEqual([
    {
      path: '/v1/boards',
      body: {
        workspaceId: ids.workspace,
        name: 'Compras',
        visibility: 'private',
      },
      key: expect.any(String),
    },
    {
      path: '/v1/boards/' + newBoard + '/groups',
      body: { name: 'Grupo nuevo' },
      key: expect.any(String),
    },
  ]);
  expect(posts[1]!.key).not.toBe(posts[0]!.key);
  // The sidebar lists it without a reload.
  await (await sidebar()).findByRole('link', { name: 'Compras' });
  await idle(app);
});

it('sends the description and the workspace visibility from the home page', async () => {
  const { posts } = setupApi({
    boards: [board(ids.board, 'Departamento de sistemas')],
  });
  const app = open('/');
  const main = await home();
  await main.findByRole('link', { name: 'Departamento de sistemas' });
  fireEvent.click(main.getByRole('button', { name: createIn }));
  await dialog();
  await fill(boardName, 'Auditorías');
  await fill('Descripción', ' Revisiones del mes ');
  fireEvent.click(screen.getByRole('radio', { name: /^Empresa/ }));
  submit();
  await region('Grupo nuevo');
  expect(posts[0]!.body).toEqual({
    workspaceId: ids.workspace,
    name: 'Auditorías',
    description: 'Revisiones del mes',
    visibility: 'workspace',
  });
  // Back home, the refreshed list has the new board.
  fireEvent.click((await sidebar()).getByRole('link', { name: 'Inicio' }));
  await (await home()).findByRole('link', { name: 'Auditorías' });
  await idle(app);
});

it('offers creating a board where a workspace has none', async () => {
  setupApi();
  const app = open('/');
  const empty = (
    await (
      await home()
    ).findByText('Este espacio de trabajo no tiene tableros.')
  ).parentElement!;
  fireEvent.click(within(empty).getByRole('button', { name: createIn }));
  await dialog();
  await idle(app);
});

it('names each workspace in its create button and creates there', async () => {
  const { posts } = setupApi({
    workspaces: [
      workspace(ids.workspace, 'Grupo GAB'),
      workspace(ids.otherWorkspace, 'Agrícola'),
    ],
  });
  const app = open('/settings/email');
  const nav = await sidebar();
  await nav.findByRole('button', { name: createIn });
  fireEvent.click(
    nav.getByRole('button', { name: 'Crear tablero en Agrícola' }),
  );
  within(await dialog()).getByText('Agrícola');
  await fill(boardName, 'Riego');
  submit();
  await region('Grupo nuevo');
  expect(posts[0]!.body).toMatchObject({ workspaceId: ids.otherWorkspace });
  await idle(app);
});

it('requires a board name within the shared limit', async () => {
  const { posts } = setupApi();
  const app = open('/');
  await openFromSidebar(app);
  const input = await screen.findByLabelText<HTMLInputElement>(boardName);
  expect(input.maxLength).toBe(255);
  for (const value of ['   ', 'x'.repeat(256)]) {
    fireEvent.change(input, { target: { value } });
    submit();
    await screen.findByText('Revise el campo «Nombre del tablero».');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(input, { target: { value: 'Válido' } });
    await waitFor(() =>
      expect(input.getAttribute('aria-invalid')).toBe('false'),
    );
  }
  expect(posts).toHaveLength(0);
});

it('creates one board on a double submit', async () => {
  const { state, posts } = setupApi();
  let release = () => {};
  state.gate = new Promise((resolve) => (release = resolve));
  const app = open('/');
  await openFromSidebar(app);
  await fill(boardName, 'Compras');
  const form = (await dialog()).querySelector('form')!;
  fireEvent.submit(form);
  fireEvent.submit(form);
  await screen.findByRole('button', { name: 'Procesando…' });
  await waitFor(() => expect(posts).toHaveLength(1));
  release();
  await region('Grupo nuevo');
  expect(posts.filter((p) => p.path === '/v1/boards')).toHaveLength(1);
  expect(state.boards).toHaveLength(1);
  await idle(app);
});

it('opens the board even when its first group fails', async () => {
  const { state, posts } = setupApi();
  state.fail.group = { status: 500, code: 'INTERNAL_ERROR' };
  const app = open('/');
  await openFromSidebar(app);
  await fill(boardName, 'Compras');
  submit();
  await screen.findByText('Este tablero aún no tiene grupos.');
  await screen.findByRole('button', { name: 'Agregar grupo' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(posts.filter((p) => p.path === '/v1/boards')).toHaveLength(1);
  await idle(app);
});

it.each([
  ['member', 409, 'CONFLICT', /^No se pudo crear el tablero\. Actualice/],
  ['admin', 409, 'CONFLICT', /debe ser miembro de «Grupo GAB»/],
  ['member', 403, 'FORBIDDEN', /No tiene permiso .* en «Grupo GAB»/],
  ['member', 404, 'NOT_FOUND', /No tiene permiso .* en «Grupo GAB»/],
  ['member', 503, 'INTERNAL_ERROR', /Compruebe su conexión/],
])(
  'keeps the input and explains a failed board (%s, %s)',
  async (role, status, code, message) => {
    const { state, posts } = setupApi({ role });
    state.fail.board = { status, code };
    const app = open('/');
    await openFromSidebar(app);
    await fill(boardName, 'Compras');
    await fill('Descripción', 'De temporada');
    fireEvent.click(screen.getByRole('radio', { name: /^Empresa/ }));
    submit();
    expect((await screen.findByRole('alert')).textContent).toMatch(message);
    const value = (label: string) =>
      screen.getByLabelText<HTMLInputElement>(label).value;
    expect(value(boardName)).toBe('Compras');
    expect(value('Descripción')).toBe('De temporada');
    expect(
      screen.getByRole<HTMLInputElement>('radio', { name: /^Empresa/ }).checked,
    ).toBe(true);
    expect(posts).toHaveLength(1);
    await idle(app);
  },
);

it('reuses the idempotency key when retrying, also after reopening', async () => {
  const { state, posts } = setupApi();
  state.fail.board = { status: 500, code: 'INTERNAL_ERROR' };
  const app = open('/');
  await openFromSidebar(app);
  await fill(boardName, 'Compras');
  submit();
  await screen.findByRole('alert');
  await click('Cancelar');
  await openFromSidebar(app);
  await fill(boardName, 'Compras');
  state.fail.board = null;
  submit();
  await region('Grupo nuevo');
  const keys = posts.filter((p) => p.path === '/v1/boards').map((p) => p.key);
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  await idle(app);
});

it('stays on the page when the dialog is closed while creating', async () => {
  const { state } = setupApi();
  let release = () => {};
  state.gate = new Promise((resolve) => (release = resolve));
  const app = open('/');
  await openFromSidebar(app);
  await fill(boardName, 'Compras');
  submit();
  await screen.findByRole('button', { name: 'Procesando…' });
  await click('Cancelar');
  release();
  await (await sidebar()).findByRole('link', { name: 'Compras' });
  await idle(app);
  expect(app.router.state.location.pathname).toBe('/');
});

it('ends the session when creating answers 401', async () => {
  const { state } = setupApi();
  state.fail.board = { status: 401, code: 'UNAUTHORIZED' };
  const app = open('/');
  await openFromSidebar(app);
  await fill(boardName, 'Compras');
  submit();
  await screen.findByRole('heading', { name: 'Iniciar sesión' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await idle(app);
});

it('ends the session when the first group answers 401', async () => {
  const { state } = setupApi();
  state.fail.group = { status: 401, code: 'UNAUTHORIZED' };
  const app = open('/');
  await openFromSidebar(app);
  await fill(boardName, 'Compras');
  submit();
  await screen.findByRole('heading', { name: 'Iniciar sesión' });
  await idle(app);
  expect(app.router.state.location.pathname).toBe('/login');
});

it('moves focus into the dialog and returns it to the opener', async () => {
  setupApi();
  const app = open('/');
  const opener = await openFromSidebar(app);
  expect(document.activeElement).toBe(screen.getByLabelText(boardName));
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement).toBe(opener);
  fireEvent.click(opener);
  await click('Cancelar');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement).toBe(opener);
});

it('creates from the narrow-viewport menu and closes it', async () => {
  setupApi();
  const app = open('/');
  const toggle = await screen.findByRole('button', {
    name: 'Menú de navegación',
  });
  fireEvent.click(toggle);
  await openFromSidebar(app);
  // Outside the menu: a hidden ancestor would hide the open dialog too.
  expect((await dialog()).closest('nav')).toBeNull();
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  await fill(boardName, 'Compras');
  submit();
  await region('Grupo nuevo');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  await idle(app);
});

it('lets an administrator create the first workspace and a board in it', async () => {
  const { posts } = setupApi({ role: 'admin', workspaces: [] });
  const app = open('/');
  const main = await home();
  fireEvent.click(await main.findByRole('button', { name: createWorkspace }));
  await dialog(createWorkspace);
  await fill(workspaceName, ' Agrícola ');
  submit(createWorkspace);
  await region('Agrícola');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(posts).toEqual([
    {
      path: '/v1/workspaces',
      body: { name: 'Agrícola' },
      key: expect.any(String),
    },
  ]);
  fireEvent.click(
    await (
      await sidebar()
    ).findByRole('button', { name: 'Crear tablero en Agrícola' }),
  );
  await dialog();
  await fill(boardName, 'Riego');
  submit();
  await region('Grupo nuevo');
  expect(posts[1]!.body).toMatchObject({ workspaceId: ids.otherWorkspace });
  await idle(app);
});

it.each([
  [403, 'FORBIDDEN', /Solo un administrador/],
  [500, 'INTERNAL_ERROR', /Compruebe su conexión/],
])(
  'keeps the workspace name and explains a failure (%s)',
  async (status, code, message) => {
    const { state } = setupApi({ role: 'admin' });
    state.fail.workspace = { status, code };
    const app = open('/');
    const nav = await sidebar();
    fireEvent.click(await nav.findByRole('button', { name: createWorkspace }));
    await dialog(createWorkspace);
    await fill(workspaceName, 'Agrícola');
    submit(createWorkspace);
    expect((await screen.findByRole('alert')).textContent).toMatch(message);
    expect(screen.getByLabelText<HTMLInputElement>(workspaceName).value).toBe(
      'Agrícola',
    );
    await idle(app);
  },
);

it('tells members without workspaces who can add them', async () => {
  setupApi({ workspaces: [] });
  const app = open('/');
  await screen.findByText('Aún no tiene proyectos asignados.');
  screen.getByText(/Un administrador debe agregar su cuenta/);
  expect(screen.queryByRole('button', { name: createWorkspace })).toBeNull();
  await idle(app);
});

it('hides workspace creation from members who have workspaces', async () => {
  setupApi();
  const app = open('/');
  await (await sidebar()).findByRole('button', { name: createIn });
  expect(screen.queryByRole('button', { name: createWorkspace })).toBeNull();
  await idle(app);
});
