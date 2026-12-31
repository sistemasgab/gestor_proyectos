import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { Link, Outlet, useNavigate } from '@tanstack/react-router';
import {
  queryOptions,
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
  session,
  useIdempotentAction,
} from './api';
import { CellValue, paletteColor, type Column } from './cells';
import {
  AddColumnButton,
  ColumnHeader,
  ColumnTools,
  useColumnTools,
} from './columns';
import { useCreateBoard, useCreateWorkspace } from './create-board';
import { EditableCell, type Item } from './editors';
import { Form, UserMessage } from './forms';
import { FilterBar, type BoardSearch } from './filters';
import { ChevronDownIcon, PlusIcon, TableIcon } from './icons';
import { boardKey, groupItemsKey } from './keys';
import {
  BoardReorder,
  DragHandle,
  ItemHandle,
  itemsQueryKey,
  SortableItems,
  SortableRow,
  useGroupDrag,
} from './reorder';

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

// The workspaces and boards the user can see, shared by the home screen and
// the sidebar so both read one cache entry.
export const workspacesQuery = queryOptions({
  queryKey: ['workspaces'],
  queryFn: async () =>
    active(await getAllPages('/v1/workspaces', workspaceSchema)),
});
export const workspaceBoardsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: ['boards', workspaceId],
    queryFn: async () =>
      active(await getAllPages('/v1/boards', boardSchema, { workspaceId })),
  });

export function Projects({ admin }: { admin: boolean }) {
  const workspaces = useQuery(workspacesQuery);
  const create = useCreateWorkspace();
  return (
    <section className="projects">
      <h2>Mis proyectos</h2>
      {workspaces.isPending ? (
        <Loading />
      ) : workspaces.isError ? (
        <LoadError error={workspaces.error} what="sus proyectos" />
      ) : workspaces.data.length === 0 ? (
        <div className="empty-note">
          {admin ? (
            <>
              <p>
                Aún no hay espacios de trabajo. Cree el primero para organizar
                sus tableros.
              </p>
              <button type="button" onClick={create.open}>
                <PlusIcon />
                Crear espacio de trabajo
              </button>
            </>
          ) : (
            <>
              <p>Aún no tiene proyectos asignados.</p>
              <p>
                Un administrador debe agregar su cuenta a un espacio de trabajo.
              </p>
            </>
          )}
        </div>
      ) : (
        workspaces.data.map((w) => (
          <Workspace key={w.id} id={w.id} name={w.name} />
        ))
      )}
      {create.dialog}
    </section>
  );
}
function Workspace({ id, name }: { id: string; name: string }) {
  const heading = useId();
  const boards = useQuery(workspaceBoardsQuery(id));
  const create = useCreateBoard({ id, name });
  const createButton = (
    <button
      type="button"
      className="secondary"
      aria-label={'Crear tablero en ' + name}
      onClick={create.open}
    >
      <PlusIcon />
      Crear tablero
    </button>
  );
  const empty = boards.data?.length === 0;
  return (
    <section aria-labelledby={heading}>
      <div className="workspace-head">
        <h3 id={heading}>{name}</h3>
        {!empty && createButton}
      </div>
      {boards.isPending ? (
        <Loading />
      ) : boards.isError ? (
        <LoadError error={boards.error} what="los tableros" />
      ) : empty ? (
        <div className="empty-note">
          <p>Este espacio de trabajo no tiene tableros.</p>
          {createButton}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table" aria-labelledby={heading}>
            <thead>
              <tr>
                <th scope="col">Tablero</th>
                <th scope="col">Visibilidad</th>
              </tr>
            </thead>
            <tbody>
              {boards.data.map((b) => (
                <tr key={b.id}>
                  <td>
                    <Link
                      className="board-link"
                      to="/boards/$boardId"
                      params={{ boardId: b.id }}
                    >
                      {/* The same swatch the sidebar gives this board. */}
                      <span
                        className="board-swatch"
                        style={{ background: paletteColor(b.id) }}
                        aria-hidden="true"
                      />
                      {b.name}
                    </Link>
                  </td>
                  <td>{b.visibility === 'private' ? 'Privado' : 'Empresa'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {create.dialog}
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

// Collapsed group ids per viewer and board. Storage may be unavailable
// (private mode, blocked site data), or the viewer unknown; collapsing then
// lasts for the visit.
function useCollapsed(boardId: string) {
  // The secured route loaded the session; reading it never refetches.
  const viewer = useQuery({ ...session, enabled: false }).data?.id;
  const key = viewer && 'gab:collapsed:' + viewer + ':' + boardId;
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => {
    if (!key) return new Set();
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
      return new Set(
        Array.isArray(stored)
          ? stored.filter((id): id is string => typeof id === 'string')
          : [],
      );
    } catch {
      return new Set();
    }
  });
  const toggle = (groupId: string) => {
    const next = new Set(collapsed);
    if (!next.delete(groupId)) next.add(groupId);
    setCollapsed(next);
    if (!key) return;
    try {
      localStorage.setItem(key, JSON.stringify([...next]));
    } catch {
      // Keep the in-memory state only.
    }
  };
  return [collapsed, toggle] as const;
}

export function Board({
  boardId,
  search,
}: {
  boardId: string;
  search: BoardSearch;
}) {
  const { path, detail, groups, columns, people } = useBoard(boardId);
  const navigate = useNavigate();
  const [collapsed, toggle] = useCollapsed(boardId);
  const filter = search.filter && JSON.stringify(search.filter);
  // The filter (as sent) the API last rejected with a 400.
  const [rejected, setRejected] = useState<string>();
  // Tasks loaded per group, reported only by expanded groups showing their
  // unfiltered rows: the board is empty once every group reports none.
  const [counts, setCounts] = useState<Record<string, number | undefined>>({});
  const reportCount = useCallback(
    (groupId: string, count: number | undefined) =>
      setCounts((known) =>
        known[groupId] === count ? known : { ...known, [groupId]: count },
      ),
    [],
  );
  // The group whose "Nueva tarea" field the toolbar button last asked for.
  const [addFocus, setAddFocus] = useState({ groupId: '', request: 0 });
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
  const canEdit = can.has('item.write');
  const canGroup = can.has('group.write');
  const canColumn = can.has('column.write');
  const empty =
    groups.data.length > 0 && groups.data.every((g) => counts[g.id] === 0);
  // Reuses the add-task form of the first expanded group, expanding the first
  // group when all of them are collapsed.
  const newTask = () => {
    const target =
      groups.data.find((g) => !collapsed.has(g.id)) ?? groups.data[0];
    if (!target) return;
    if (collapsed.has(target.id)) toggle(target.id);
    setAddFocus({ groupId: target.id, request: addFocus.request + 1 });
  };
  return (
    <div className="board">
      <div className="board-view">
        <header className="board-head">
          <h1>{detail.data.name}</h1>
          {detail.data.description && <p>{detail.data.description}</p>}
          {archived && (
            <p className="board-banner">
              Este tablero está archivado; solo puede consultarlo.
            </p>
          )}
        </header>
        {/* The only view there is: shown as current, with nothing to switch. */}
        <ul className="view-tabs" aria-label="Vistas del tablero">
          <li aria-current="true">
            <TableIcon />
            Tabla principal
          </li>
        </ul>
        <div className="board-toolbar">
          {canEdit && groups.data.length > 0 && (
            <button type="button" className="new-task" onClick={newTask}>
              Nueva tarea
            </button>
          )}
          <FilterBar
            search={search}
            columns={columns.data}
            people={people.data}
            invalid={filter !== undefined && rejected === filter}
            onChange={(next) =>
              void navigate({
                to: '.',
                search: {
                  ...(next.q && { q: next.q }),
                  ...(next.filter && { filter: next.filter }),
                },
                replace: true,
              })
            }
          />
        </div>
        {groups.data.length > 0 && (
          <ColumnTools
            boardId={boardId}
            columns={columns.data}
            enabled={canColumn}
          >
            <BoardReorder
              boardId={boardId}
              view={{ q: search.q, filter }}
              groups={groups.data}
            >
              {groups.data.map((group) => (
                <GroupSection
                  key={group.id}
                  path={path}
                  boardId={boardId}
                  group={group}
                  columns={columns.data}
                  people={people.data}
                  canEdit={canEdit}
                  canMove={canGroup}
                  search={search}
                  filter={filter}
                  onRejected={() => setRejected(filter)}
                  onCount={reportCount}
                  collapsed={collapsed.has(group.id)}
                  onToggle={() => toggle(group.id)}
                  focusAdd={
                    addFocus.groupId === group.id ? addFocus.request : 0
                  }
                />
              ))}
            </BoardReorder>
          </ColumnTools>
        )}
        {groups.data.length === 0 ? (
          <div className="board-empty">
            <p className="board-empty-title">Este tablero está vacío</p>
            <p>Este tablero aún no tiene grupos.</p>
            {canGroup && <p>Agregue el primer grupo en «Nuevo grupo».</p>}
          </div>
        ) : (
          empty && (
            <div className="board-empty">
              <p className="board-empty-title">Este tablero está vacío</p>
              {canEdit && (
                <p>
                  Escriba su primera tarea en «Nueva tarea» y pulse «Agregar
                  tarea».
                </p>
              )}
              {canColumn && (
                <p>
                  Use el botón + de la tabla para agregar las columnas que
                  necesite: estado, personas, fecha.
                </p>
              )}
            </div>
          )
        )}
        {canGroup && <NewGroup path={path} boardId={boardId} />}
      </div>
      {/* The item panel route renders over the board. */}
      <Outlet />
    </div>
  );
}

function NewGroup({ path, boardId }: { path: string; boardId: string }) {
  const client = useQueryClient();
  const run = useIdempotentAction();
  return (
    <div className="add-group">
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
              throw new UserMessage(
                describe(e, 'No se pudo agregar el grupo.'),
              );
            }),
          );
          await client.invalidateQueries({
            queryKey: [...boardKey(boardId), 'groups'],
          });
        }}
      />
    </div>
  );
}

function GroupSection({
  path,
  boardId,
  group,
  columns,
  people,
  canEdit,
  canMove,
  search,
  filter,
  onRejected,
  onCount,
  collapsed,
  onToggle,
  focusAdd,
}: {
  path: string;
  boardId: string;
  group: Group;
  columns: Column[];
  people: ReadonlyMap<string, string>;
  canEdit: boolean;
  canMove: boolean;
  search: BoardSearch;
  // `search.filter` as sent to the API (JSON).
  filter: string | undefined;
  onRejected: () => void;
  // The loaded task count, or undefined while it says nothing about the group
  // (collapsed, loading, failed or filtered).
  onCount: (groupId: string, count: number | undefined) => void;
  collapsed: boolean;
  onToggle: () => void;
  // Changes (to a non-zero value) to move focus to this group's new task field.
  focusAdd: number;
}) {
  const heading = useId();
  const body = useId();
  const client = useQueryClient();
  const run = useIdempotentAction();
  const { q } = search;
  const filtered = Boolean(q || filter);
  const items = useInfiniteQuery({
    // Filters go after the group prefix, so invalidating a group's rows
    // (refreshItem, the item panel) reaches every filtered variant.
    queryKey: itemsQueryKey(boardId, group.id, { q, filter }),
    queryFn: ({ pageParam }) =>
      getJson(path + '/items', itemPageSchema, {
        groupId: group.id,
        q,
        filter,
        limit: ITEM_PAGE_SIZE,
        cursor: pageParam,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    // A collapsed group fetches nothing until it is expanded.
    enabled: !collapsed,
  });
  // The API answers 400 to filters that no longer apply (archived column).
  const rejected =
    filter !== undefined &&
    items.error instanceof Failure &&
    items.error.status === 400;
  useEffect(() => {
    if (rejected) onRejected();
  }, [rejected, onRejected]);
  const rows = useMemo(
    () => items.data?.pages.flatMap((p) => p.items) ?? [],
    [items.data],
  );
  const loaded = !collapsed && items.isSuccess;
  const count = loaded && !filtered ? rows.length : undefined;
  useEffect(() => onCount(group.id, count), [onCount, group.id, count]);
  const addRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusAdd) addRow.current?.querySelector('input')?.focus();
  }, [focusAdd]);
  const { setNode, style, isDragging, handle, setZone, zoneOver } =
    useGroupDrag(group, canMove);
  return (
    <section
      ref={setNode}
      aria-labelledby={heading}
      className={isDragging ? 'group dragging' : 'group'}
      style={
        {
          ...style,
          '--group-color': group.color ?? paletteColor(group.id),
        } as CSSProperties
      }
    >
      <div
        ref={setZone}
        className={zoneOver ? 'group-head drop-target' : 'group-head'}
      >
        {handle && (
          <DragHandle label={'Mover grupo «' + group.name + '»'} {...handle} />
        )}
        <button
          type="button"
          className="group-toggle"
          aria-expanded={!collapsed}
          aria-controls={body}
          aria-label={
            (collapsed ? 'Expandir' : 'Contraer') + ' «' + group.name + '»'
          }
          onClick={onToggle}
        >
          <ChevronDownIcon />
        </button>
        <h2 id={heading}>{group.name}</h2>
        {loaded && (
          <span className="group-count">
            {rows.length === 0
              ? 'Sin tareas'
              : // More pages may follow: the loaded rows are a lower bound.
                rows.length +
                (items.hasNextPage ? '+' : '') +
                (rows.length === 1 && !items.hasNextPage
                  ? ' tarea'
                  : ' tareas')}
          </span>
        )}
      </div>
      <div id={body} hidden={collapsed} className="group-body">
        {collapsed ? null : items.isPending ? (
          <Loading />
        ) : rows.length === 0 && items.isError ? null : (
          <>
            {/* Empty groups keep the header: columns are added from it. */}
            <ItemTable
              labelledBy={heading}
              groupName={group.name}
              boardId={boardId}
              items={rows}
              columns={columns}
              people={people}
              canEdit={canEdit}
              search={search}
            />
            {rows.length === 0 && (
              <p>
                {filtered
                  ? 'Ninguna tarea coincide con los filtros.'
                  : 'Este grupo no tiene tareas.'}
              </p>
            )}
          </>
        )}
        {/* A failed "Cargar más" keeps the loaded rows; the button retries.
            Rejected filters are reported once, above the groups. */}
        {!collapsed && items.isError && !rejected && (
          <LoadError error={items.error} what="las tareas" />
        )}
        {!collapsed && items.hasNextPage && (
          <button
            className="load-more"
            disabled={items.isFetchingNextPage}
            onClick={() => void items.fetchNextPage()}
          >
            {items.isFetchingNextPage ? 'Cargando…' : 'Cargar más'}
          </button>
        )}
        {!collapsed && canEdit && (
          <div ref={addRow} className="add-item">
            <PlusIcon />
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
                await client.invalidateQueries({
                  queryKey: groupItemsKey(boardId, group.id),
                });
              }}
            />
          </div>
        )}
      </div>
    </section>
  );
}

function ItemTable({
  labelledBy,
  groupName,
  boardId,
  items,
  columns,
  people,
  canEdit,
  search,
}: {
  labelledBy: string;
  groupName: string;
  boardId: string;
  items: Item[];
  columns: Column[];
  people: ReadonlyMap<string, string>;
  canEdit: boolean;
  search: BoardSearch;
}) {
  const canColumn = useColumnTools() !== null;
  const defs = useMemo<ColumnDef<Item>[]>(
    () => [
      {
        id: 'name',
        header: 'Tarea',
        cell: ({ row }) => (
          <span className="item-name">
            <ItemHandle name={row.original.name} />
            <Link
              to="/boards/$boardId/items/$itemId"
              params={{ boardId, itemId: row.original.id }}
              search={search}
              title={row.original.name}
            >
              {row.original.name}
            </Link>
          </span>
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
            <span className="cell-value">
              <CellValue
                column={column}
                value={row.original.values[column.id]}
                people={people}
                itemId={row.original.id}
              />
            </span>
          ),
      })),
    ],
    [boardId, columns, people, canEdit, search],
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
      <table className="board-table" aria-labelledby={labelledBy}>
        <thead>
          {table.getHeaderGroups().map((headerGroup) => (
            <tr key={headerGroup.id}>
              {headerGroup.headers.map((header) => {
                const column = columns.find((c) => c.id === header.id);
                return (
                  // Named by the title alone, without its menu button.
                  <th key={header.id} scope="col" aria-label={column?.title}>
                    {/* Not through flexRender, which remounts a header (and
                        drops its focus) whenever the definitions change. */}
                    {column ? (
                      <ColumnHeader column={column} groupName={groupName} />
                    ) : (
                      flexRender(
                        header.column.columnDef.header,
                        header.getContext(),
                      )
                    )}
                  </th>
                );
              })}
              {canColumn && (
                <th scope="col" className="column-add">
                  <AddColumnButton groupName={groupName} />
                </th>
              )}
            </tr>
          ))}
        </thead>
        <tbody>
          <SortableItems items={items}>
            {table.getRowModel().rows.map((row) => (
              <SortableRow
                key={row.original.id}
                item={row.original}
                enabled={canEdit && !row.original.archivedAt}
              >
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
                {canColumn && <td className="column-add" />}
              </SortableRow>
            ))}
          </SortableItems>
        </tbody>
      </table>
    </div>
  );
}
