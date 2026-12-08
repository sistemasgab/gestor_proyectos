import { useId, useMemo } from 'react';
import { Link, Outlet } from '@tanstack/react-router';
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from '@tanstack/react-table';
import type { z } from 'zod';
import {
  boardDetailSchema,
  boardPersonSchema,
  boardSchema,
  columnSchema,
  groupSchema,
  itemPageSchema,
  itemSchema,
  workspaceSchema,
} from '@gab/shared';
import {
  describe,
  Failure,
  getAllPages,
  getJson,
  postJson,
  useIdempotentAction,
} from './api';
import { CellValue, type Column } from './cells';
import { EditableCell, type Item } from './editors';
import { Form, UserMessage } from './forms';
import { boardKey, groupItemsKey } from './keys';

type Group = z.output<typeof groupSchema>;
const ITEM_PAGE_SIZE = '50';
const active = <T extends { archivedAt: string | null }>(rows: T[]) =>
  rows.filter((row) => !row.archivedAt);
export const Loading = () => <p role="status">Cargando…</p>;
export const LoadError = ({
  error,
  what,
}: {
  error: unknown;
  what: string;
}) => <p role="alert">{describe(error, 'No se pudo cargar ' + what + '.')}</p>;

export function Projects() {
  const workspaces = useQuery({
    queryKey: ['workspaces'],
    queryFn: async () =>
      active(await getAllPages('/v1/workspaces', workspaceSchema)),
  });
  return (
    <section>
      <h2>Mis proyectos</h2>
      {workspaces.isPending ? (
        <Loading />
      ) : workspaces.isError ? (
        <LoadError error={workspaces.error} what="sus proyectos" />
      ) : workspaces.data.length === 0 ? (
        <p>Aún no tiene proyectos asignados.</p>
      ) : (
        workspaces.data.map((w) => (
          <Workspace key={w.id} id={w.id} name={w.name} />
        ))
      )}
    </section>
  );
}
function Workspace({ id, name }: { id: string; name: string }) {
  const heading = useId();
  const boards = useQuery({
    queryKey: ['boards', id],
    queryFn: async () =>
      active(await getAllPages('/v1/boards', boardSchema, { workspaceId: id })),
  });
  return (
    <section aria-labelledby={heading}>
      <h3 id={heading}>{name}</h3>
      {boards.isPending ? (
        <Loading />
      ) : boards.isError ? (
        <LoadError error={boards.error} what="los tableros" />
      ) : boards.data.length === 0 ? (
        <p>Este espacio de trabajo no tiene tableros.</p>
      ) : (
        <ul>
          {boards.data.map((b) => (
            <li key={b.id}>
              <Link to="/boards/$boardId" params={{ boardId: b.id }}>
                {b.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function useBoard(boardId: string) {
  const path = '/v1/boards/' + encodeURIComponent(boardId);
  const key = boardKey(boardId);
  const detail = useQuery({
    queryKey: key,
    queryFn: () => getJson(path, boardDetailSchema),
  });
  const enabled = detail.isSuccess;
  const groups = useQuery({
    queryKey: [...key, 'groups'],
    queryFn: async () =>
      active(await getAllPages(path + '/groups', groupSchema)),
    enabled,
  });
  const columns = useQuery({
    queryKey: [...key, 'columns'],
    queryFn: async () =>
      active(await getAllPages(path + '/columns', columnSchema)),
    enabled,
  });
  const people = useQuery({
    queryKey: [...key, 'people'],
    queryFn: async () =>
      new Map(
        (await getAllPages(path + '/people', boardPersonSchema)).map((p) => [
          p.id,
          p.name,
        ]),
      ),
    enabled,
  });
  return { path, detail, groups, columns, people };
}

// The API answers 400/403/404 alike for boards the user cannot see, including
// when access is lost between the detail and its dependent reads.
export const unavailable = (error: unknown) =>
  error instanceof Failure &&
  (error.status === 400 || error.status === 403 || error.status === 404);

export function Board({ boardId }: { boardId: string }) {
  const { path, detail, groups, columns, people } = useBoard(boardId);
  const failed = [detail, groups, columns, people].find((q) => q.isError);
  if (failed && unavailable(failed.error))
    return (
      <>
        <h1>Tablero no disponible</h1>
        <p>No encontramos este tablero o no tiene acceso.</p>
        <Link to="/">Volver al inicio</Link>
      </>
    );
  if (failed)
    return (
      <>
        <h1>No se pudo cargar la página</h1>
        <LoadError error={failed.error} what="el tablero" />
        <Link to="/">Volver al inicio</Link>
      </>
    );
  if (!detail.data || !groups.data || !columns.data || !people.data)
    return <Loading />;
  // Archived boards (or boards in an archived workspace) are read-only, even for owners.
  const archived = detail.data.archived;
  const can = new Set(archived ? [] : detail.data.capabilities);
  return (
    <div className="board">
      <h1>{detail.data.name}</h1>
      {detail.data.description && <p>{detail.data.description}</p>}
      {archived && <p>Este tablero está archivado; solo puede consultarlo.</p>}
      {groups.data.length === 0 ? (
        <p>Este tablero aún no tiene grupos.</p>
      ) : (
        groups.data.map((group) => (
          <GroupSection
            key={group.id}
            path={path}
            boardId={boardId}
            group={group}
            columns={columns.data}
            people={people.data}
            canEdit={can.has('item.write')}
          />
        ))
      )}
      {can.has('group.write') && <NewGroup path={path} boardId={boardId} />}
      {/* The item panel route renders over the board. */}
      <Outlet />
    </div>
  );
}

function NewGroup({ path, boardId }: { path: string; boardId: string }) {
  const client = useQueryClient();
  const run = useIdempotentAction();
  return (
    <Form
      keys={['groupName']}
      submit="Agregar grupo"
      clearOnSuccess
      onSubmit={async ({ groupName }) => {
        const body = { name: groupName };
        await run(body, (idempotencyKey) =>
          postJson(path + '/groups', body, groupSchema, {
            idempotencyKey,
          }).catch((e: unknown) => {
            throw new UserMessage(describe(e, 'No se pudo agregar el grupo.'));
          }),
        );
        await client.invalidateQueries({
          queryKey: [...boardKey(boardId), 'groups'],
        });
      }}
    />
  );
}

function GroupSection({
  path,
  boardId,
  group,
  columns,
  people,
  canEdit,
}: {
  path: string;
  boardId: string;
  group: Group;
  columns: Column[];
  people: ReadonlyMap<string, string>;
  canEdit: boolean;
}) {
  const heading = useId();
  const client = useQueryClient();
  const run = useIdempotentAction();
  const queryKey = groupItemsKey(boardId, group.id);
  const items = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) =>
      getJson(path + '/items', itemPageSchema, {
        groupId: group.id,
        limit: ITEM_PAGE_SIZE,
        cursor: pageParam,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const rows = useMemo(
    () => items.data?.pages.flatMap((p) => p.items) ?? [],
    [items.data],
  );
  return (
    <section
      aria-labelledby={heading}
      className="group"
      style={group.color ? { borderInlineStartColor: group.color } : undefined}
    >
      <h2 id={heading}>{group.name}</h2>
      {items.isPending ? (
        <Loading />
      ) : rows.length > 0 ? (
        <ItemTable
          labelledBy={heading}
          boardId={boardId}
          items={rows}
          columns={columns}
          people={people}
          canEdit={canEdit}
        />
      ) : items.isError ? null : (
        <p>Este grupo no tiene tareas.</p>
      )}
      {/* A failed "Cargar más" keeps the loaded rows; the button retries. */}
      {items.isError && <LoadError error={items.error} what="las tareas" />}
      {items.hasNextPage && (
        <button
          className="secondary"
          disabled={items.isFetchingNextPage}
          onClick={() => void items.fetchNextPage()}
        >
          {items.isFetchingNextPage ? 'Cargando…' : 'Cargar más'}
        </button>
      )}
      {canEdit && (
        <Form
          keys={['taskName']}
          submit="Agregar tarea"
          clearOnSuccess
          onSubmit={async ({ taskName }) => {
            const body = { name: taskName, groupId: group.id };
            await run(body, (idempotencyKey) =>
              postJson(path + '/items', body, itemSchema, {
                idempotencyKey,
              }).catch((e: unknown) => {
                throw new UserMessage(
                  describe(e, 'No se pudo agregar la tarea.'),
                );
              }),
            );
            await client.invalidateQueries({ queryKey });
          }}
        />
      )}
    </section>
  );
}

function ItemTable({
  labelledBy,
  boardId,
  items,
  columns,
  people,
  canEdit,
}: {
  labelledBy: string;
  boardId: string;
  items: Item[];
  columns: Column[];
  people: ReadonlyMap<string, string>;
  canEdit: boolean;
}) {
  const defs = useMemo<ColumnDef<Item>[]>(
    () => [
      {
        id: 'name',
        header: 'Tarea',
        cell: ({ row }) => (
          <Link
            to="/boards/$boardId/items/$itemId"
            params={{ boardId, itemId: row.original.id }}
          >
            {row.original.name}
          </Link>
        ),
      },
      ...columns.map((column): ColumnDef<Item> => ({
        id: column.id,
        header: column.title,
        cell: ({ row }) =>
          canEdit && !row.original.archivedAt ? (
            <EditableCell
              column={column}
              item={row.original}
              boardId={boardId}
              people={people}
            />
          ) : (
            <CellValue
              column={column}
              value={row.original.values[column.id]}
              people={people}
            />
          ),
      })),
    ],
    [boardId, columns, people, canEdit],
  );
  // react-hooks/incompatible-library warns here; it only matters under the React
  // Compiler, which this build does not use, and nothing below memoizes table methods.
  const table = useReactTable({
    data: items,
    columns: defs,
    getCoreRowModel: getCoreRowModel(),
  });
  return (
    <div className="table-scroll">
      <table aria-labelledby={labelledBy}>
        <thead>
          {table.getHeaderGroups().map((headerGroup) => (
            <tr key={headerGroup.id}>
              {headerGroup.headers.map((header) => (
                <th key={header.id} scope="col">
                  {flexRender(
                    header.column.columnDef.header,
                    header.getContext(),
                  )}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((row) => (
            <tr key={row.original.id}>
              {row.getVisibleCells().map((cell) => (
                <td key={cell.id}>
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
