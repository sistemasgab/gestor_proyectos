// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { MAX_FILE_SIZE_BYTES } from '@gab/shared';
import { open, openTab, server, setupScreens, user } from './support';
import {
  at,
  editor,
  ids,
  owner,
  page,
  task,
  taskHandlers,
  uuid,
} from './board-fixtures';

setupScreens();
const path = '/boards/' + ids.board + '/items/' + task;
const storage = 'http://127.0.0.1:58333/gab-files/';
const commentId = uuid(701);
type Row = {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  itemId: string | null;
  columnId: string | null;
  commentId: string | null;
  uploaderId: string;
  status: 'pending' | 'ready';
  createdAt: string;
};
const fileRow = (n: number, fields: Partial<Row> = {}): Row => ({
  id: uuid(800 + n),
  name: 'informe-' + n + '.pdf',
  mimeType: 'application/pdf',
  size: 1024,
  itemId: task,
  columnId: null,
  commentId: null,
  uploaderId: owner,
  status: 'ready',
  createdAt: at,
  ...fields,
});
type Call = {
  method: string;
  path: string;
  body: unknown;
  key: string | null;
  contentType: string | null;
};

function handlers({
  viewer = owner,
  files = [] as Row[],
  ...options
}: Parameters<typeof taskHandlers>[0] & {
  viewer?: string;
  files?: Row[];
} = {}) {
  taskHandlers(options);
  const state = {
    files: [...files],
    createStatus: 0,
    putStatus: 200,
    downloads: 0,
  };
  const calls: Call[] = [];
  const record = async (request: Request, body = true) => {
    const call: Call = {
      method: request.method,
      path: new URL(request.url).pathname,
      body: body ? await request.json().catch(() => null) : null,
      key: request.headers.get('Idempotency-Key'),
      contentType: request.headers.get('Content-Type'),
    };
    calls.push(call);
    return call;
  };
  const create =
    (parent: (params: Record<string, unknown>) => Partial<Row>) =>
    async ({
      request,
      params,
    }: {
      request: Request;
      params: Record<string, unknown>;
    }) => {
      const { body } = await record(request);
      if (state.createStatus)
        return HttpResponse.json(
          { code: state.createStatus === 503 ? 'SERVICE_UNAVAILABLE' : 'X' },
          { status: state.createStatus },
        );
      const fields = body as Pick<Row, 'name' | 'mimeType' | 'size'> & {
        columnId?: string;
      };
      const row = fileRow(state.files.length + 50, {
        itemId: null,
        ...parent(params),
        name: fields.name,
        mimeType: fields.mimeType,
        size: fields.size,
        columnId: fields.columnId ?? null,
        uploaderId: viewer,
        status: 'pending',
      });
      state.files.push(row);
      return HttpResponse.json(
        {
          file: row,
          upload: {
            url: storage + 'uploads/' + row.id + '?X-Amz-Signature=abc',
            method: 'PUT',
            headers: { 'Content-Type': row.mimeType },
            expiresAt: at,
          },
        },
        { status: 201 },
      );
    };
  server.use(
    http.get('*/api/auth/get-session', () =>
      HttpResponse.json({
        session: { id: 'active' },
        user: { ...user, id: viewer },
      }),
    ),
    http.get('*/v1/items/:itemId/comments', () =>
      page([
        {
          id: commentId,
          itemId: task,
          authorId: owner,
          body: 'Primera nota',
          createdAt: at,
          updatedAt: at,
        },
      ]),
    ),
    http.get('*/v1/items/:itemId/files', () =>
      page(state.files.filter((f) => f.itemId && f.status === 'ready')),
    ),
    http.get('*/v1/comments/:commentId/files', ({ params }) =>
      page(
        state.files.filter(
          (f) => f.commentId === params.commentId && f.status === 'ready',
        ),
      ),
    ),
    http.post(
      '*/v1/items/:itemId/files',
      create((params) => ({ itemId: params.itemId as string })),
    ),
    http.post(
      '*/v1/comments/:commentId/files',
      create((params) => ({ commentId: params.commentId as string })),
    ),
    http.put(storage + 'uploads/:fileId', async ({ request }) => {
      await record(request, false);
      return new HttpResponse(null, { status: state.putStatus });
    }),
    http.post('*/v1/files/:fileId/confirm', async ({ request, params }) => {
      await record(request);
      const row = state.files.find((f) => f.id === params.fileId)!;
      row.status = 'ready';
      return HttpResponse.json(row);
    }),
    http.get('*/v1/files/:fileId/download', async ({ request }) => {
      await record(request, false);
      state.downloads += 1;
      return HttpResponse.json({
        url: storage + 'download/' + state.downloads,
        expiresAt: at,
      });
    }),
    http.delete('*/v1/files/:fileId', async ({ request, params }) => {
      await record(request, false);
      state.files = state.files.filter((f) => f.id !== params.fileId);
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return { state, calls };
}

// The task's own files live behind the "Archivos" tab.
const attachments = () => openTab('Archivos');
const comments = () => screen.findByRole('tabpanel', { name: 'Comentarios' });
const pdf = (name = 'acta.pdf') =>
  new File(['%PDF-1.7 hola'], name, { type: 'application/pdf' });
async function choose(label: string, file: File) {
  fireEvent.change(await screen.findByLabelText(label), {
    target: { files: [file] },
  });
}

it('uploads through create, a credential-free signed PUT and confirm', async () => {
  const { calls } = handlers();
  // MSW does not expose a request's credentials mode: read what the web passed.
  const transfer = vi.spyOn(globalThis, 'fetch');
  open(path);
  await within(await attachments()).findByText('Aún no hay archivos.');
  await choose('Agregar archivo a la tarea', pdf());
  await within(await attachments()).findByText('acta.pdf');
  expect(calls.map((c) => c.method + ' ' + c.path)).toEqual([
    'POST /v1/items/' + task + '/files',
    'PUT /gab-files/uploads/' + uuid(850),
    'POST /v1/files/' + uuid(850) + '/confirm',
  ]);
  expect(calls[0]?.body).toEqual({
    name: 'acta.pdf',
    mimeType: 'application/pdf',
    size: 13,
  });
  // File creates are excluded from idempotent replays (T7b).
  expect(calls[0]?.key).toBeNull();
  expect(calls[1]?.contentType).toBe('application/pdf');
  const put = transfer.mock.calls.find(([url]) =>
    String(url).startsWith(storage),
  );
  expect(put?.[1]).toMatchObject({
    method: 'PUT',
    credentials: 'omit',
    headers: { 'Content-Type': 'application/pdf' },
  });
});

it('rejects oversized and disallowed files before calling the API', async () => {
  const { calls } = handlers();
  open(path);
  const big = pdf('grande.pdf');
  Object.defineProperty(big, 'size', { value: MAX_FILE_SIZE_BYTES + 1 });
  await choose('Agregar archivo a la tarea', big);
  await within(await attachments()).findByText(/supera el límite de 25 MB/);
  await choose(
    'Agregar archivo a la tarea',
    new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' }),
  );
  await within(await attachments()).findByText(/tipo de archivo no está/);
  expect(calls).toHaveLength(0);
});

it.each([
  { status: 409, message: /límite de 20 archivos/ },
  { status: 503, message: /almacenamiento de archivos no está disponible/ },
])('explains a $status on create', async ({ status, message }) => {
  const { state } = handlers();
  state.createStatus = status;
  open(path);
  await choose('Agregar archivo a la tarea', pdf());
  await within(await attachments()).findByText(message);
});

it('discards the pending file when the signed upload fails', async () => {
  const { state, calls } = handlers();
  state.putStatus = 403;
  open(path);
  await choose('Agregar archivo a la tarea', pdf());
  await within(await attachments()).findByText(/No se pudo subir el archivo/);
  await waitFor(() =>
    expect(calls.map((c) => c.method)).toEqual(['POST', 'PUT', 'DELETE']),
  );
  expect(state.files).toHaveLength(0);
});

it('requests a fresh signed download URL on every click', async () => {
  const { calls } = handlers({ files: [fileRow(1)] });
  // Imported after MSW starts: the auth client keeps the fetch it first sees.
  const { browser } = await import('../src/files');
  const navigate = vi.spyOn(browser, 'open').mockImplementation(() => {});
  open(path);
  const download = await within(await attachments()).findByRole('button', {
    name: 'Descargar informe-1.pdf',
  });
  fireEvent.click(download);
  await waitFor(() =>
    expect(navigate).toHaveBeenCalledWith(storage + 'download/1'),
  );
  fireEvent.click(download);
  await waitFor(() =>
    expect(navigate).toHaveBeenCalledWith(storage + 'download/2'),
  );
  expect(calls.filter((c) => c.path.endsWith('/download'))).toHaveLength(2);
});

it('lets uploaders delete their own files after confirmation', async () => {
  const { calls } = handlers({
    viewer: 'b'.repeat(32),
    files: [fileRow(1), fileRow(2, { uploaderId: 'b'.repeat(32) })],
  });
  open(path);
  const list = await attachments();
  await within(list).findByText('informe-1.pdf');
  expect(
    within(list).queryByRole('button', { name: 'Eliminar informe-1.pdf' }),
  ).toBeNull();
  fireEvent.click(
    await within(list).findByRole('button', { name: 'Eliminar informe-2.pdf' }),
  );
  expect(calls).toHaveLength(0);
  fireEvent.click(
    await within(list).findByRole('button', { name: 'Confirmar eliminación' }),
  );
  await waitFor(() =>
    expect(within(list).queryByText('informe-2.pdf')).toBeNull(),
  );
  expect(calls.map((c) => c.method + ' ' + c.path)).toEqual([
    'DELETE /v1/files/' + uuid(802),
  ]);
});

it('lets board owners delete any file', async () => {
  handlers({
    viewer: 'b'.repeat(32),
    capabilities: [...editor, 'board.members.manage'],
    files: [fileRow(1)],
  });
  open(path);
  await within(await attachments()).findByRole('button', {
    name: 'Eliminar informe-1.pdf',
  });
});

it('keeps archived tasks downloadable and read-only', async () => {
  handlers({ itemArchivedAt: at, files: [fileRow(1)] });
  open(path);
  const list = await attachments();
  await within(list).findByRole('button', { name: 'Descargar informe-1.pdf' });
  expect(within(list).queryByRole('button', { name: /Eliminar/ })).toBeNull();
  expect(screen.queryByLabelText('Agregar archivo a la tarea')).toBeNull();
});

it('offers no uploads to viewers', async () => {
  handlers({ capabilities: ['board.view'], files: [fileRow(1)] });
  open(path);
  await within(await attachments()).findByText('informe-1.pdf');
  expect(screen.queryByLabelText('Agregar archivo a la tarea')).toBeNull();
  expect(screen.queryByLabelText('Agregar archivo a «Archivos»')).toBeNull();
});

it('counts files column files in the table, read-only', async () => {
  handlers({
    files: [
      fileRow(1, { columnId: ids.files }),
      fileRow(2, { columnId: ids.files }),
      fileRow(3),
    ],
  });
  open('/boards/' + ids.board);
  const table = await screen.findByRole('table');
  await within(table).findByText('2 archivos');
});

it('uploads to a files column with its columnId from the panel', async () => {
  const { calls } = handlers({ files: [fileRow(1, { columnId: ids.files })] });
  open(path);
  const column = await screen.findByRole('group', { name: 'Archivos' });
  await within(column).findByText('informe-1.pdf');
  // Column files are listed under their column, not with the attachments.
  await within(await attachments()).findByText('Aún no hay archivos.');
  await choose('Agregar archivo a «Archivos»', pdf());
  await within(column).findByText('acta.pdf');
  expect(calls[0]?.body).toEqual({
    name: 'acta.pdf',
    mimeType: 'application/pdf',
    size: 13,
    columnId: ids.files,
  });
});

it('attaches files to the viewer’s own comments', async () => {
  const { calls } = handlers({
    files: [fileRow(1, { itemId: null, commentId })],
  });
  open(path);
  await within(await comments()).findByText('informe-1.pdf');
  await choose('Adjuntar archivo al comentario', pdf());
  await within(await comments()).findByText('acta.pdf');
  expect(calls[0]?.path).toBe('/v1/comments/' + commentId + '/files');
  expect(calls[0]?.body).toEqual({
    name: 'acta.pdf',
    mimeType: 'application/pdf',
    size: 13,
  });
});

it('offers no comment attachments to other members', async () => {
  handlers({
    viewer: 'b'.repeat(32),
    files: [fileRow(1, { itemId: null, commentId })],
  });
  open(path);
  await within(await comments()).findByText('informe-1.pdf');
  expect(screen.queryByLabelText('Adjuntar archivo al comentario')).toBeNull();
});
