import {
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { z } from 'zod';
import {
  activityEntrySchema,
  activityPageSchema,
  itemSchema,
  itemWithValuesSchema,
  type groupSchema,
} from '@gab/shared';
import { describe, getJson, patchJson } from './api';
import { LoadError, Loading, unavailable, useBoard } from './boards';
import { CellValue, UNKNOWN_PERSON, type Column } from './cells';
import {
  ColumnEditor,
  PendingSavesContext,
  refreshItem,
  settleSaves,
  type Item,
  type PendingSaves,
} from './editors';
import { Form, UserMessage } from './forms';
import { Comments } from './comments';
import { Files } from './files';
import type { BoardSearch } from './filters';
import { groupItemsKey, itemKey, itemPath } from './keys';

type Entry = z.output<typeof activityEntrySchema>;
type Group = z.output<typeof groupSchema>;

// A modal side sheet on the native dialog, like the admin Dialog. Escape and
// "Cerrar" both call close; an editor that handles Escape prevents it first.
function Sheet({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.defaultPrevented) {
          e.preventDefault();
          close();
        }
      }}
    >
      <div className="sheet-head">
        <h2 id={id}>{title}</h2>
        <button type="button" className="secondary" onClick={close}>
          Cerrar
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function ItemPanel({
  boardId,
  itemId,
  search,
}: {
  boardId: string;
  itemId: string;
  // The board's search and filters, kept when the panel closes.
  search: BoardSearch;
}) {
  const navigate = useNavigate();
  const close = () =>
    void navigate({ to: '/boards/$boardId', params: { boardId }, search });
  const { detail, groups, columns, people } = useBoard(boardId);
  const item = useQuery({
    queryKey: itemKey(itemId),
    queryFn: () => getJson(itemPath(itemId), itemWithValuesSchema),
  });
  // A task of another board is treated like one the user cannot see.
  const missing =
    (item.isError && unavailable(item.error)) ||
    (item.data !== undefined && item.data.boardId !== boardId);
  const ready =
    item.data && detail.data && groups.data && columns.data && people.data;
  const title = missing
    ? 'Tarea no disponible'
    : item.isError
      ? 'No se pudo cargar la tarea'
      : (item.data?.name ?? 'Tarea');
  return (
    <Sheet title={title} close={close}>
      {missing ? (
        <p>No encontramos esta tarea o no tiene acceso.</p>
      ) : item.isError ? (
        <LoadError error={item.error} what="la tarea" />
      ) : !ready ? (
        <Loading />
      ) : (
        <ItemDetails
          boardId={boardId}
          item={item.data}
          groups={groups.data}
          columns={columns.data}
          people={people.data}
          editable={
            !detail.data.archived &&
            detail.data.capabilities.includes('item.write')
          }
          commentsWritable={
            !detail.data.archived &&
            !item.data.archivedAt &&
            detail.data.capabilities.includes('comment.write')
          }
          filesWritable={
            !detail.data.archived &&
            !item.data.archivedAt &&
            detail.data.capabilities.includes('file.write')
          }
          moderator={detail.data.capabilities.includes('board.members.manage')}
          close={close}
        />
      )}
    </Sheet>
  );
}

function ItemDetails({
  boardId,
  item,
  groups,
  columns,
  people,
  editable,
  commentsWritable,
  filesWritable,
  moderator,
  close,
}: {
  boardId: string;
  item: Item;
  groups: Group[];
  columns: Column[];
  people: ReadonlyMap<string, string>;
  editable: boolean;
  commentsWritable: boolean;
  filesWritable: boolean;
  moderator: boolean;
  close: () => void;
}) {
  const attachmentsHeading = useId();
  const client = useQueryClient();
  const archived = item.archivedAt !== null;
  const canEdit = editable && !archived;
  const group = groups.find((g) => g.id === item.groupId);
  const [pending] = useState<PendingSaves>(() => new Map());
  return (
    <PendingSavesContext.Provider value={pending}>
      {archived && <p>Esta tarea está archivada.</p>}
      {canEdit && (
        <Form
          // Remounts after a rename so the field shows the stored name.
          key={item.name}
          keys={['itemName']}
          submit="Cambiar nombre"
          defaults={{ itemName: item.name }}
          onSubmit={async ({ itemName }) => {
            try {
              await patchJson(
                itemPath(item.id),
                { name: itemName },
                itemSchema,
              );
            } catch (e) {
              throw new UserMessage(
                describe(e, 'No se pudo cambiar el nombre de la tarea.'),
              );
            }
            await refreshItem(client, boardId, item);
          }}
        />
      )}
      <dl className="fields">
        {canEdit ? (
          <MoveToGroup boardId={boardId} item={item} groups={groups} />
        ) : (
          group && (
            <div className="field">
              <dt>Grupo</dt>
              <dd>{group.name}</dd>
            </div>
          )
        )}
        {columns.map((column) => (
          <div key={column.id} className="field">
            <dt>{column.title}</dt>
            <dd>
              {column.type === 'files' ? (
                <div role="group" aria-label={column.title}>
                  <Files
                    parent={{ itemId: item.id, columnId: column.id }}
                    uploadLabel={'Agregar archivo a «' + column.title + '»'}
                    emptyText="Sin archivos."
                    uploadable={filesWritable}
                    writable={filesWritable}
                    moderator={moderator}
                  />
                </div>
              ) : canEdit ? (
                <ColumnEditor
                  // A stored value change remounts the editor with a fresh draft.
                  key={JSON.stringify(item.values[column.id] ?? null)}
                  column={column}
                  item={item}
                  boardId={boardId}
                  people={people}
                />
              ) : (
                <CellValue
                  column={column}
                  value={item.values[column.id]}
                  people={people}
                />
              )}
            </dd>
          </div>
        ))}
      </dl>
      {canEdit && <ArchiveItem boardId={boardId} item={item} close={close} />}
      <section aria-labelledby={attachmentsHeading} className="attachments">
        <h3 id={attachmentsHeading}>Archivos adjuntos</h3>
        <Files
          parent={{ itemId: item.id }}
          uploadLabel="Agregar archivo a la tarea"
          emptyText="Aún no hay archivos."
          uploadable={filesWritable}
          writable={filesWritable}
          moderator={moderator}
        />
      </section>
      <Comments
        key={item.id}
        itemId={item.id}
        people={people}
        writable={commentsWritable}
        filesWritable={filesWritable}
        moderator={moderator}
      />
      <Activity itemId={item.id} columns={columns} people={people} />
    </PendingSavesContext.Provider>
  );
}

// The keyboard and screen reader alternative to dragging a row to another
// group: the task is appended to the chosen group.
function MoveToGroup({
  boardId,
  item,
  groups,
}: {
  boardId: string;
  item: Item;
  groups: Group[];
}) {
  const client = useQueryClient();
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function move(groupId: string) {
    setBusy(true);
    setError('');
    try {
      await patchJson(itemPath(item.id), { groupId }, itemSchema);
    } catch (e) {
      setError(describe(e, 'No se pudo mover la tarea.'));
    } finally {
      // Also after a failure: the move may have landed without a response.
      await Promise.all(
        [
          itemKey(item.id),
          groupItemsKey(boardId, item.groupId),
          groupItemsKey(boardId, groupId),
        ].map((queryKey) => client.invalidateQueries({ queryKey })),
      );
      setBusy(false);
    }
  }
  return (
    <div className="field">
      <dt>
        <label htmlFor={id}>Mover a grupo</label>
      </dt>
      <dd>
        <select
          id={id}
          value={item.groupId}
          disabled={busy}
          onChange={(e) => void move(e.target.value)}
        >
          {/* An archived current group is still shown as the selection. */}
          {!groups.some((g) => g.id === item.groupId) && (
            <option value={item.groupId}>Grupo actual</option>
          )}
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
        {error && <p role="alert">{error}</p>}
      </dd>
    </div>
  );
}

function ArchiveItem({
  boardId,
  item,
  close,
}: {
  boardId: string;
  item: Item;
  close: () => void;
}) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useContext(PendingSavesContext);
  async function archive() {
    setBusy(true);
    setError('');
    // Archiving first would reject the panel's pending value saves.
    if (pending && !(await settleSaves(pending))) {
      setError('Guarde o corrija los cambios pendientes antes de archivar.');
      setBusy(false);
      return;
    }
    try {
      await patchJson(itemPath(item.id), { archived: true }, itemSchema);
    } catch (e) {
      setError(describe(e, 'No se pudo archivar la tarea.'));
      setBusy(false);
      return;
    }
    await client.invalidateQueries({
      queryKey: groupItemsKey(boardId, item.groupId),
    });
    close();
    // Marked stale only: refetching now would flash the archived state.
    void client.invalidateQueries({
      queryKey: itemKey(item.id),
      refetchType: 'none',
    });
  }
  return (
    <div className="actions">
      <button
        type="button"
        className="secondary"
        disabled={busy}
        onClick={() => void archive()}
      >
        {busy ? 'Archivando…' : 'Archivar tarea'}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

const timeFormat = new Intl.DateTimeFormat('es', {
  dateStyle: 'medium',
  timeStyle: 'short',
});
// Activity carries no values (privacy): sentences name the column only.
function sentence(entry: Entry, columns: Column[]) {
  switch (entry.action) {
    case 'item.created':
      return 'creó la tarea';
    case 'item.renamed':
      return 'renombró la tarea';
    case 'item.moved':
      return 'movió la tarea de grupo';
    case 'item.archived':
      return 'archivó la tarea';
    case 'item.restored':
      return 'restauró la tarea';
    case 'item.value_set':
    case 'item.value_cleared': {
      const column = columns.find((c) => c.id === entry.metadata.columnId);
      const name = column ? '«' + column.title + '»' : 'una columna';
      return (
        (entry.action === 'item.value_set' ? 'actualizó ' : 'borró ') + name
      );
    }
    case 'comment.created':
      return 'comentó';
    case 'file.added':
      return 'agregó un archivo';
    case 'file.removed':
      return 'quitó un archivo';
  }
}

function Activity({
  itemId,
  columns,
  people,
}: {
  itemId: string;
  columns: Column[];
  people: ReadonlyMap<string, string>;
}) {
  const heading = useId();
  const feed = useInfiniteQuery({
    queryKey: [...itemKey(itemId), 'activity'],
    queryFn: ({ pageParam }) =>
      getJson(itemPath(itemId) + '/activity', activityPageSchema, {
        cursor: pageParam,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const entries = feed.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section aria-labelledby={heading} className="activity">
      <h3 id={heading}>Actividad</h3>
      {feed.isPending ? (
        <Loading />
      ) : entries.length > 0 ? (
        <ol>
          {entries.map((entry) => (
            <li key={entry.id}>
              {(people.get(entry.actorId) ?? UNKNOWN_PERSON) +
                ' ' +
                sentence(entry, columns)}{' '}
              ·{' '}
              <time dateTime={entry.createdAt}>
                {timeFormat.format(new Date(entry.createdAt))}
              </time>
            </li>
          ))}
        </ol>
      ) : feed.isError ? null : (
        <p>Aún no hay actividad.</p>
      )}
      {feed.isError && <LoadError error={feed.error} what="la actividad" />}
      {feed.hasNextPage && (
        <button
          type="button"
          className="secondary"
          disabled={feed.isFetchingNextPage}
          onClick={() => void feed.fetchNextPage()}
        >
          {feed.isFetchingNextPage ? 'Cargando…' : 'Cargar más'}
        </button>
      )}
    </section>
  );
}
