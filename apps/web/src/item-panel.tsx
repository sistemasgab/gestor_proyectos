import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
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
import {
  Avatar,
  CellValue,
  fillStyle,
  UNKNOWN_PERSON,
  settingsOf,
  valueOf,
  type Column,
} from './cells';
import {
  ColumnEditor,
  PendingSavesContext,
  refreshItem,
  settleSaves,
  type Item,
  type PendingSaves,
} from './editors';
import { Form, UserMessage } from './forms';
import { Comments, useCommentFeed } from './comments';
import { Files } from './files';
import type { BoardSearch } from './filters';
import {
  ActivityIcon,
  ArchiveIcon,
  ChevronRightIcon,
  CloseIcon,
  CommentIcon,
  PaperclipIcon,
} from './icons';
import { groupItemsKey, itemKey, itemPath } from './keys';

type Entry = z.output<typeof activityEntrySchema>;
type Group = z.output<typeof groupSchema>;

// A modal side sheet on the native dialog, like the admin Dialog. Escape and
// "Cerrar" both call close; an editor that handles Escape prevents it first.
function Sheet({
  labelledBy,
  close,
  children,
}: {
  labelledBy: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={labelledBy}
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
      {children}
    </dialog>
  );
}

// The sheet's top: close, where the task lives, its actions, then the title
// that names the dialog. The title is kept for assistive technology only when
// an editable name field shows it instead.
function SheetHead({
  titleId,
  title,
  titleHidden = false,
  close,
  crumbs,
  children,
}: {
  titleId: string;
  title: string;
  titleHidden?: boolean;
  close: () => void;
  crumbs?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="sheet-head">
      <div className="sheet-bar">
        <button
          type="button"
          className="icon-button"
          aria-label="Cerrar"
          title="Cerrar"
          onClick={close}
        >
          <CloseIcon />
        </button>
        {crumbs}
        {children}
      </div>
      <h2 id={titleId} className={titleHidden ? 'sr-only' : 'sheet-title'}>
        {title}
      </h2>
    </header>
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
  const titleId = useId();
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
    <Sheet labelledBy={titleId} close={close}>
      {!missing && !item.isError && ready ? (
        <ItemDetails
          titleId={titleId}
          boardId={boardId}
          boardName={detail.data.name}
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
      ) : (
        <>
          <SheetHead titleId={titleId} title={title} close={close} />
          <div className="sheet-body">
            {missing ? (
              <p>No encontramos esta tarea o no tiene acceso.</p>
            ) : item.isError ? (
              <LoadError error={item.error} what="la tarea" />
            ) : (
              <Loading />
            )}
          </div>
        </>
      )}
    </Sheet>
  );
}

// The fill of a status field's current label, so its editor can carry the
// label color like the read-only value does.
function statusFill(column: Column, value: unknown) {
  const labelId = valueOf('status', value)?.labelId;
  return fillStyle(
    settingsOf(column, 'status')?.labels.find((l) => l.id === labelId)?.color,
  );
}

function ItemDetails({
  titleId,
  boardId,
  boardName,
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
  titleId: string;
  boardId: string;
  boardName: string;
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
  const client = useQueryClient();
  const archived = item.archivedAt !== null;
  const canEdit = editable && !archived;
  const group = groups.find((g) => g.id === item.groupId);
  const [pending] = useState<PendingSaves>(() => new Map());
  const comments = useCommentFeed(item.id);
  // Only a fully loaded feed knows how many comments there are.
  const commentCount =
    comments.data && !comments.hasNextPage
      ? comments.data.pages.reduce((sum, page) => sum + page.items.length, 0)
      : 0;
  return (
    <PendingSavesContext.Provider value={pending}>
      <SheetHead
        titleId={titleId}
        title={item.name}
        titleHidden={canEdit}
        close={close}
        crumbs={
          <p className="crumbs">
            <span>{boardName}</span>
            {group && (
              <>
                <ChevronRightIcon />
                <span
                  className="crumb-group"
                  style={{ '--group-color': group.color } as CSSProperties}
                >
                  {group.name}
                </span>
              </>
            )}
          </p>
        }
      >
        {canEdit && <ArchiveItem boardId={boardId} item={item} close={close} />}
      </SheetHead>
      <div className="sheet-body">
        {canEdit && (
          <div className="item-rename">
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
          </div>
        )}
        {archived && <p className="sheet-banner">Esta tarea está archivada.</p>}
        <dl className="fields">
          {columns.map((column) => {
            const fill =
              canEdit && column.type === 'status'
                ? statusFill(column, item.values[column.id])
                : undefined;
            return (
              <div key={column.id} className="field">
                <dt>{column.title}</dt>
                <dd
                  className={
                    column.type === 'status'
                      ? fill
                        ? 'field-status filled'
                        : 'field-status'
                      : undefined
                  }
                  style={fill}
                >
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
            );
          })}
          {/* Read-only, the group is named once, in the header's path. */}
          {canEdit && (
            <MoveToGroup boardId={boardId} item={item} groups={groups} />
          )}
        </dl>
      </div>
      <Tabs
        tabs={[
          {
            id: 'comments',
            label: 'Comentarios',
            icon: <CommentIcon />,
            count: commentCount,
            content: (
              <Comments
                key={item.id}
                itemId={item.id}
                people={people}
                writable={commentsWritable}
                filesWritable={filesWritable}
                moderator={moderator}
              />
            ),
          },
          {
            id: 'files',
            label: 'Archivos',
            icon: <PaperclipIcon />,
            content: (
              <Files
                parent={{ itemId: item.id }}
                uploadLabel="Agregar archivo a la tarea"
                emptyText="Aún no hay archivos."
                uploadable={filesWritable}
                writable={filesWritable}
                moderator={moderator}
              />
            ),
          },
          {
            id: 'activity',
            label: 'Actividad',
            icon: <ActivityIcon />,
            content: (
              <Activity itemId={item.id} columns={columns} people={people} />
            ),
          },
        ]}
      />
    </PendingSavesContext.Provider>
  );
}

type Tab = {
  id: string;
  label: string;
  icon: ReactNode;
  // Shown after the label when above zero.
  count?: number;
  content: ReactNode;
};

// The ids of the hidden panels that hold an error message.
const hiddenAlerts = (root: HTMLElement | null) =>
  [...(root?.children ?? [])]
    .filter(
      (panel) =>
        (panel as HTMLElement).hidden && panel.querySelector('[role="alert"]'),
    )
    .map((panel) => panel.id)
    .join(' ');

// Tabs with automatic activation: the arrow keys, Home and End move focus and
// selection together. Every panel stays mounted, so a draft or an upload in
// one tab survives a visit to another; the hidden ones leave the tab order
// and the accessibility tree.
function Tabs({ tabs }: { tabs: Tab[] }) {
  const base = useId();
  const [selected, setSelected] = useState(tabs[0]!.id);
  const list = useRef<HTMLDivElement>(null);
  const [panels, setPanels] = useState<HTMLDivElement | null>(null);
  // An error raised in a hidden panel (a failed upload, a rejected comment)
  // would go unseen and unannounced: its tab is marked until it is opened.
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!panels) return () => {};
      const observer = new MutationObserver(notify);
      observer.observe(panels, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['hidden', 'role'],
      });
      return () => observer.disconnect();
    },
    [panels],
  );
  const alerts = useSyncExternalStore(subscribe, () => hiddenAlerts(panels))
    .split(' ')
    .filter(Boolean);
  const flagged = tabs.filter((tab) => alerts.includes(base + tab.id));
  function onKeyDown(e: KeyboardEvent) {
    const at = tabs.findIndex((tab) => tab.id === selected);
    const next =
      e.key === 'ArrowRight'
        ? (at + 1) % tabs.length
        : e.key === 'ArrowLeft'
          ? (at - 1 + tabs.length) % tabs.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? tabs.length - 1
              : -1;
    if (next < 0) return;
    e.preventDefault();
    setSelected(tabs[next]!.id);
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  }
  return (
    <>
      <div ref={list} role="tablist" className="tabs" onKeyDown={onKeyDown}>
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            className="tab"
            aria-selected={tab.id === selected}
            aria-controls={base + tab.id}
            tabIndex={tab.id === selected ? 0 : -1}
            onClick={() => setSelected(tab.id)}
          >
            {tab.icon}
            {/* The panel takes its name from the label alone. */}
            <span id={base + tab.id + '-label'}>{tab.label}</span>
            {!!tab.count && (
              <>
                {' '}
                <span>/ {tab.count}</span>
              </>
            )}
            {flagged.includes(tab) && (
              <span className="tab-alert">
                <span className="sr-only">, con errores</span>
              </span>
            )}
          </button>
        ))}
      </div>
      {flagged.length > 0 && (
        <p role="status" className="sr-only">
          {flagged
            .map((tab) => 'Hay un error en «' + tab.label + '».')
            .join(' ')}
        </p>
      )}
      <div ref={setPanels} className="tab-panels">
        {tabs.map((tab) => (
          <div
            key={tab.id}
            id={base + tab.id}
            role="tabpanel"
            className="tab-panel"
            aria-labelledby={base + tab.id + '-label'}
            tabIndex={0}
            hidden={tab.id !== selected}
          >
            {tab.content}
          </div>
        ))}
      </div>
    </>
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
    <>
      <button
        type="button"
        className="icon-button"
        disabled={busy}
        aria-label={busy ? 'Archivando…' : 'Archivar tarea'}
        title="Archivar tarea"
        onClick={() => void archive()}
      >
        <ArchiveIcon />
      </button>
      {error && <p role="alert">{error}</p>}
    </>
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
    <div className="activity">
      {feed.isPending ? (
        <Loading />
      ) : entries.length > 0 ? (
        <ol>
          {entries.map((entry) => {
            const actor = people.get(entry.actorId);
            return (
              <li key={entry.id}>
                <Avatar id={entry.actorId} name={actor} />
                <span>
                  {(actor ?? UNKNOWN_PERSON) + ' ' + sentence(entry, columns)} ·{' '}
                  <time dateTime={entry.createdAt}>
                    {timeFormat.format(new Date(entry.createdAt))}
                  </time>
                </span>
              </li>
            );
          })}
        </ol>
      ) : feed.isError ? null : (
        <p className="empty">Aún no hay actividad.</p>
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
    </div>
  );
}
