import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { arrayMove } from '@dnd-kit/sortable';
import { useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import {
  columnSchema,
  type ColumnType,
  type updateColumnSchema,
} from '@gab/shared';
import {
  deleteJson,
  describe,
  Failure,
  patchJson,
  postJson,
  useIdempotentAction,
} from './api';
import {
  fillStyle,
  formatNumber,
  PALETTE,
  paletteColor,
  settingsOf,
  type Column,
} from './cells';
import { Dialog, Popover } from './dialog';
import { Form, UserMessage } from './forms';
import {
  ArchiveIcon,
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  CalendarIcon,
  FileIcon,
  HashIcon,
  ListIcon,
  MoreIcon,
  PaperclipIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  StatusIcon,
  TextIcon,
  TrashIcon,
  UsersIcon,
} from './icons';
import { boardItemsKey, boardKey } from './keys';
import { placementAt } from './reorder';

// Managing a board's columns. Every group repeats the table header, so its
// buttons only say what to open; one panel per board shows it.

const TYPES: {
  type: ColumnType;
  name: string;
  color: string;
  icon: ReactNode;
}[] = [
  { type: 'status', name: 'Estado', color: '#1f8a5b', icon: <StatusIcon /> },
  { type: 'people', name: 'Personas', color: '#2f6fb7', icon: <UsersIcon /> },
  { type: 'date', name: 'Fecha', color: '#7b4fa6', icon: <CalendarIcon /> },
  { type: 'number', name: 'Números', color: '#b4610b', icon: <HashIcon /> },
  { type: 'text', name: 'Texto', color: '#64786f', icon: <TextIcon /> },
  {
    type: 'long_text',
    name: 'Texto largo',
    color: '#64786f',
    icon: <FileIcon />,
  },
  {
    type: 'dropdown',
    name: 'Desplegable',
    color: '#477c92',
    icon: <ListIcon />,
  },
  {
    type: 'files',
    name: 'Archivos',
    color: '#c0392f',
    icon: <PaperclipIcon />,
  },
];
// The names and colors of the demo board's status labels.
const LABELS = [
  { name: 'En curso', color: '#fdab3d' },
  { name: 'Listo', color: '#00c875' },
  { name: 'Detenido', color: '#df2f4a' },
];
const defaultLabels = () =>
  LABELS.map((label) => ({ id: crypto.randomUUID(), ...label }));
type Labels = ReturnType<typeof defaultLabels>;

const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toLowerCase();
function freeTitle(base: string, columns: Column[]) {
  const taken = new Set(columns.map((c) => c.title.trim().toLowerCase()));
  let title = base;
  for (let n = 2; taken.has(title.toLowerCase()); n++) title = base + ' ' + n;
  return title;
}
function explain(error: unknown, fallback: string) {
  const status = error instanceof Failure ? error.status : undefined;
  return describe(
    error,
    status === 403
      ? 'No tiene permiso para cambiar las columnas de este tablero.'
      : status === 404
        ? 'La columna o el tablero ya no está disponible. Actualice la página.'
        : status === 409
          ? 'El tablero cambió mientras tanto. Actualice la página y vuelva a intentarlo.'
          : fallback,
  );
}
// React Query tells its observers in a timer after a refetch settles. Closing
// a panel after that timer returns focus once the new header is in the page.
const rendered = () => new Promise((resolve) => setTimeout(resolve));
// For a Form, which shows the text of a UserMessage as it is.
const explained = (fallback: string) => (error: unknown) => {
  throw new UserMessage(explain(error, fallback));
};
const columnPath = (column: Column) =>
  '/v1/columns/' + encodeURIComponent(column.id);
type ColumnPatch = z.input<typeof updateColumnSchema>;
const patchColumn = (column: Column, patch: ColumnPatch) =>
  patchJson(columnPath(column), patch, columnSchema);
// One request at a time, with its error in words.
function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // A second click can arrive before the busy state renders.
  const running = useRef(false);
  async function act(fallback: string, action: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(explain(e, fallback));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return { busy, error, act };
}
function useRefreshColumns(boardId: string) {
  const client = useQueryClient();
  // `items` when the change affects what tasks show or how they filter.
  return async ({ items = false } = {}) => {
    await Promise.all(
      [
        [...boardKey(boardId), 'columns'],
        ...(items ? [boardItemsKey(boardId)] : []),
      ].map((queryKey) => client.invalidateQueries({ queryKey })),
    );
    await rendered();
  };
}

type ColumnDialog = 'rename' | 'entries' | 'format' | 'archive';
type Panel = {
  // The id and element of the button that opened it.
  id: string;
  opener: HTMLElement;
} & ({ kind: 'add' } | { kind: 'menu' | ColumnDialog; column: Column });
type Tools = {
  openId: string | undefined;
  add: (id: string, event: MouseEvent<HTMLElement>) => void;
  menu: (id: string, event: MouseEvent<HTMLElement>, column: Column) => void;
};
const ToolsContext = createContext<Tools | null>(null);
// Null when the user cannot change this board's columns.
export const useColumnTools = () => useContext(ToolsContext);

export function ColumnTools({
  boardId,
  columns,
  enabled,
  children,
}: {
  boardId: string;
  columns: Column[];
  enabled: boolean;
  children: ReactNode;
}) {
  const [panel, setPanel] = useState<Panel | null>(null);
  // These outlive the picker, so reopening it to retry a failed column does
  // not create it twice.
  const run = useIdempotentAction();
  const [labels, setLabels] = useState(defaultLabels);
  const tools: Tools = {
    openId: panel?.id,
    add: (id, e) => setPanel({ kind: 'add', id, opener: e.currentTarget }),
    menu: (id, e, column) =>
      setPanel({ kind: 'menu', id, opener: e.currentTarget, column }),
  };
  // A panel that finishes late must not replace the one opened after it.
  const replace = (next: Panel | null) =>
    setPanel((current) => (current === panel ? next : current));
  const close = () => replace(null);
  return (
    <ToolsContext value={enabled ? tools : null}>
      {children}
      {enabled && panel?.kind === 'add' && (
        <TypePicker
          key={panel.id}
          boardId={boardId}
          columns={columns}
          labels={labels}
          opener={panel.opener}
          close={close}
          run={run}
          onCreated={(column) => {
            setLabels(defaultLabels());
            // A dropdown is of no use until it has options.
            replace(
              column.type === 'dropdown'
                ? { ...panel, kind: 'entries', column }
                : null,
            );
          }}
        />
      )}
      {enabled && panel && panel.kind !== 'add' && (
        <ColumnPanel
          key={panel.id + panel.kind}
          kind={panel.kind}
          boardId={boardId}
          column={panel.column}
          columns={columns}
          opener={panel.opener}
          close={close}
          onOpen={(kind) => replace({ ...panel, kind })}
        />
      )}
    </ToolsContext>
  );
}

function ColumnPanel({
  kind,
  columns,
  onOpen,
  ...props
}: PanelProps & {
  kind: 'menu' | ColumnDialog;
  columns: Column[];
  onOpen: (kind: ColumnDialog) => void;
}) {
  switch (kind) {
    case 'menu':
      return <ColumnMenu {...props} columns={columns} onOpen={onOpen} />;
    case 'rename':
      return <RenameDialog {...props} />;
    case 'entries': {
      const entries = ENTRIES[props.column.type];
      return entries && <EntriesDialog {...props} kind={entries} />;
    }
    case 'format':
      return <FormatDialog {...props} />;
    case 'archive':
      return <ArchiveDialog {...props} />;
  }
}

// A column's header cell content: its title and, for those who can change
// columns, the button that opens its menu.
export function ColumnHeader({
  column,
  groupName,
}: {
  column: Column;
  groupName: string;
}) {
  const tools = useColumnTools();
  const id = useId();
  if (!tools) return column.title;
  return (
    <span className="column-head">
      {column.title}
      <button
        type="button"
        className="column-menu-button"
        aria-label={
          'Opciones de la columna «' + column.title + '» en «' + groupName + '»'
        }
        aria-haspopup="dialog"
        aria-expanded={tools.openId === id}
        onClick={(e) => tools.menu(id, e, column)}
      >
        <MoreIcon />
      </button>
    </span>
  );
}

export function AddColumnButton({ groupName }: { groupName: string }) {
  const tools = useColumnTools();
  const id = useId();
  return (
    <button
      type="button"
      aria-label={'Agregar columna en «' + groupName + '»'}
      aria-haspopup="dialog"
      aria-expanded={tools?.openId === id}
      onClick={(e) => tools?.add(id, e)}
    >
      <PlusIcon />
    </button>
  );
}

function TypePicker({
  boardId,
  columns,
  labels,
  opener,
  close,
  run,
  onCreated,
}: {
  boardId: string;
  columns: Column[];
  labels: Labels;
  opener: HTMLElement;
  close: () => void;
  run: ReturnType<typeof useIdempotentAction>;
  onCreated: (column: Column) => void;
}) {
  const refresh = useRefreshColumns(boardId);
  const [search, setSearch] = useState('');
  const { busy, error, act } = useAction();
  const title = useId();
  const types = TYPES.filter(({ name }) => plain(name).includes(plain(search)));
  const add = (type: ColumnType, name: string) =>
    act('No se pudo agregar la columna.', async () => {
      // Without a placement the API adds the column at the end.
      const body = {
        type,
        title: freeTitle(name, columns),
        settings:
          type === 'status'
            ? { labels }
            : type === 'dropdown'
              ? { options: [] }
              : {},
      };
      const column = await run(body, (idempotencyKey) =>
        postJson(
          '/v1/boards/' + encodeURIComponent(boardId) + '/columns',
          body,
          columnSchema,
          { idempotencyKey },
        ),
      );
      await refresh();
      onCreated(column);
    });
  return (
    <Popover label="Agregar columna" opener={opener} close={close}>
      <div className="type-picker" aria-busy={busy}>
        <div className="type-search">
          <SearchIcon />
          <input
            type="search"
            aria-label="Buscar tipo de columna"
            placeholder="Buscar tipo de columna"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <p id={title} className="type-title">
          Tipos de columna
        </p>
        {types.length > 0 && (
          <ul className="type-list" aria-labelledby={title}>
            {types.map(({ type, name, color, icon }) => (
              <li key={type}>
                <button type="button" onClick={() => void add(type, name)}>
                  <span className="type-icon" style={fillStyle(color)}>
                    {icon}
                  </span>
                  {name}
                </button>
              </li>
            ))}
          </ul>
        )}
        {types.length === 0 && (
          <p role="status">Ningún tipo de columna coincide con la búsqueda.</p>
        )}
        {busy && <p role="status">Agregando la columna…</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </Popover>
  );
}

type PanelProps = {
  boardId: string;
  column: Column;
  opener: HTMLElement;
  close: () => void;
};

function ColumnMenu({
  boardId,
  column,
  opener,
  close,
  columns,
  onOpen,
}: PanelProps & {
  columns: Column[];
  onOpen: (kind: ColumnDialog) => void;
}) {
  const refresh = useRefreshColumns(boardId);
  const { busy, error, act } = useAction();
  const at = columns.findIndex((c) => c.id === column.id);
  const entries = ENTRIES[column.type];
  const move = (to: number) =>
    act('No se pudo mover la columna.', async () => {
      const placement = placementAt(arrayMove(columns, at, to), to);
      await patchColumn(column, { placement });
      await refresh();
      close();
    });
  return (
    <Popover
      label={'Columna «' + column.title + '»'}
      opener={opener}
      close={close}
    >
      <div className="column-menu" aria-busy={busy}>
        <button type="button" onClick={() => onOpen('rename')}>
          <PencilIcon />
          Cambiar nombre
        </button>
        {entries && (
          <button type="button" onClick={() => onOpen('entries')}>
            <ListIcon />
            Editar {entries.plural}
          </button>
        )}
        {column.type === 'number' && (
          <button type="button" onClick={() => onOpen('format')}>
            <HashIcon />
            Formato de número
          </button>
        )}
        <button
          type="button"
          disabled={at <= 0}
          onClick={() => void move(at - 1)}
        >
          <ArrowLeftIcon />
          Mover a la izquierda
        </button>
        <button
          type="button"
          disabled={at < 0 || at === columns.length - 1}
          onClick={() => void move(at + 1)}
        >
          <ArrowRightIcon />
          Mover a la derecha
        </button>
        <button type="button" onClick={() => onOpen('archive')}>
          <ArchiveIcon />
          Archivar columna
        </button>
        {busy && <p role="status">Moviendo la columna…</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </Popover>
  );
}

function RenameDialog({ boardId, column, opener, close }: PanelProps) {
  const refresh = useRefreshColumns(boardId);
  return (
    <Dialog
      title={'Cambiar nombre de «' + column.title + '»'}
      opener={opener}
      close={close}
    >
      <Form
        keys={['columnTitle']}
        defaults={{ columnTitle: column.title }}
        submit="Guardar"
        onSubmit={async ({ columnTitle }) => {
          await patchColumn(column, { title: columnTitle }).catch(
            explained('No se pudo cambiar el nombre de la columna.'),
          );
          await refresh();
          close();
        }}
      />
    </Dialog>
  );
}

// What a status label and a dropdown option have in common; only labels
// carry a color.
type Entry = { id: string; name: string; color?: string };
type EntryKind = {
  noun: string;
  plural: string;
  title: string;
  field: (n: number) => string;
  // The fewest entries the API accepts.
  min: number;
  read: (column: Column) => Entry[];
  write: (entries: Entry[]) => ColumnPatch['settings'];
};
const ENTRIES: Partial<Record<ColumnType, EntryKind>> = {
  status: {
    noun: 'etiqueta',
    plural: 'etiquetas',
    title: 'Etiquetas',
    field: (n) => 'Nombre de la etiqueta ' + n,
    min: 1,
    read: (column) => settingsOf(column, 'status')?.labels ?? [],
    write: (labels) => ({ labels }),
  },
  dropdown: {
    noun: 'opción',
    plural: 'opciones',
    title: 'Opciones',
    field: (n) => 'Opción ' + n,
    min: 0,
    read: (column) =>
      (settingsOf(column, 'dropdown')?.options ?? []).map((o) => ({
        id: o.id,
        name: o.label,
      })),
    write: (options) => ({
      options: options.map(({ id, name }) => ({ id, label: name })),
    }),
  },
};
const NEW_COLORS = [...LABELS.map((label) => label.color), ...PALETTE];
function newEntry(entries: Entry[], colored: boolean): Entry {
  const id = crypto.randomUUID();
  if (!colored) return { id, name: '' };
  const used = new Set(entries.map((e) => e.color?.toLowerCase()));
  const color = NEW_COLORS.find((c) => !used.has(c)) ?? paletteColor(id);
  return { id, name: '', color };
}

function EntriesDialog({
  boardId,
  column,
  opener,
  close,
  kind,
}: PanelProps & { kind: EntryKind }) {
  const refresh = useRefreshColumns(boardId);
  const [saved] = useState(() => kind.read(column));
  const [entries, setEntries] = useState(saved);
  const removed = saved.filter((s) => !entries.some((e) => e.id === s.id));
  const editor = useRef<HTMLDivElement>(null);
  // Rows move and vanish under the focus: the first of these controls that is
  // there and enabled takes it after the next render.
  const focusNext = useRef<string[]>([]);
  useEffect(() => {
    for (const selector of focusNext.current) {
      const control = editor.current?.querySelector<HTMLElement>(
        selector + ':not(:disabled)',
      );
      if (control) {
        control.focus();
        break;
      }
    }
    focusNext.current = [];
  });
  const row = (n: number, control: string) =>
    'li:nth-child(' + (n + 1) + ') ' + control;
  const change = (id: string, patch: Partial<Entry>) =>
    setEntries(entries.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  const move = (from: number, to: number) => {
    const [same, other] =
      to < from ? ['.entry-up', '.entry-down'] : ['.entry-down', '.entry-up'];
    focusNext.current = [row(to, same), row(to, other)];
    setEntries(arrayMove(entries, from, to));
  };
  return (
    <Dialog
      title={kind.title + ' de «' + column.title + '»'}
      opener={opener}
      close={close}
    >
      <Form
        keys={[]}
        submit="Guardar"
        onSubmit={async () => {
          const named = entries.map((e) => ({ ...e, name: e.name.trim() }));
          if (named.some((e) => !e.name))
            throw new UserMessage(
              'Escriba el nombre de cada ' + kind.noun + '.',
            );
          await patchColumn(column, { settings: kind.write(named) }).catch(
            explained('No se pudieron guardar las ' + kind.plural + '.'),
          );
          await refresh({ items: true });
          close();
        }}
      >
        <div ref={editor}>
          <ul className="entries">
            {entries.map((entry, n) => (
              <li key={entry.id}>
                <input
                  className="entry-name"
                  aria-label={kind.field(n + 1)}
                  maxLength={255}
                  style={fillStyle(entry.color)}
                  value={entry.name}
                  onChange={(e) => change(entry.id, { name: e.target.value })}
                />
                {entry.color !== undefined && (
                  <input
                    type="color"
                    aria-label={'Color de la etiqueta ' + (n + 1)}
                    // The control only takes #rrggbb; other stored notations
                    // stay as they are until a color is chosen.
                    value={
                      /^#[0-9a-f]{6}$/i.test(entry.color)
                        ? entry.color
                        : '#000000'
                    }
                    onChange={(e) =>
                      change(entry.id, { color: e.target.value })
                    }
                  />
                )}
                <button
                  type="button"
                  className="entry-up"
                  aria-label={'Subir ' + kind.noun + ' ' + (n + 1)}
                  disabled={n === 0}
                  onClick={() => move(n, n - 1)}
                >
                  <ArrowUpIcon />
                </button>
                <button
                  type="button"
                  className="entry-down"
                  aria-label={'Bajar ' + kind.noun + ' ' + (n + 1)}
                  disabled={n === entries.length - 1}
                  onClick={() => move(n, n + 1)}
                >
                  <ArrowDownIcon />
                </button>
                <button
                  type="button"
                  aria-label={'Quitar ' + kind.noun + ' ' + (n + 1)}
                  disabled={entries.length <= kind.min}
                  onClick={() => {
                    focusNext.current = [
                      row(n, '.entry-name'),
                      row(n - 1, '.entry-name'),
                      '.entry-add',
                    ];
                    setEntries(entries.filter((e) => e.id !== entry.id));
                  }}
                >
                  <TrashIcon />
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="secondary entry-add"
            data-initial-focus
            onClick={() => {
              focusNext.current = [row(entries.length, '.entry-name')];
              setEntries([
                ...entries,
                newEntry(entries, column.type === 'status'),
              ]);
            }}
          >
            <PlusIcon />
            Agregar {kind.noun}
          </button>
          {entries.length <= kind.min && kind.min > 0 && (
            <small>Debe quedar al menos una {kind.noun}.</small>
          )}
          {/* Always in the page, so the warning is announced when it fills. */}
          <p role="status" className="entries-warning">
            {removed.length > 0 &&
              'Al guardar, las tareas que usan ' +
                removed.map((e) => '«' + e.name + '»').join(', ') +
                ' dejarán de mostrar ese valor.'}
          </p>
        </div>
      </Form>
    </Dialog>
  );
}

const DECIMALS = [0, 1, 2, 3, 4, 5, 6];
const SAMPLE = 12345.5;
function FormatDialog({ boardId, column, opener, close }: PanelProps) {
  const refresh = useRefreshColumns(boardId);
  const [saved] = useState(() => settingsOf(column, 'number'));
  const [decimals, setDecimals] = useState(String(saved?.decimals ?? ''));
  const [unit, setUnit] = useState(saved?.unit ?? '');
  const ids = { decimals: useId(), unit: useId() };
  const settings = {
    ...(decimals && { decimals: Number(decimals) }),
    ...(unit.trim() && { unit: unit.trim() }),
  };
  return (
    <Dialog
      title={'Formato de «' + column.title + '»'}
      opener={opener}
      close={close}
    >
      <Form
        keys={[]}
        submit="Guardar"
        onSubmit={async () => {
          await patchColumn(column, { settings }).catch(
            explained('No se pudo guardar el formato.'),
          );
          await refresh();
          close();
        }}
      >
        <div>
          <label htmlFor={ids.decimals}>Decimales</label>
          <select
            id={ids.decimals}
            value={decimals}
            onChange={(e) => setDecimals(e.target.value)}
          >
            <option value="">Los que tenga cada número</option>
            {DECIMALS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={ids.unit}>Unidad</label>
          <input
            id={ids.unit}
            maxLength={50}
            aria-describedby={ids.unit + '-help'}
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
          />
          <small id={ids.unit + '-help'}>
            Opcional. Se muestra después del número, por ejemplo: MXN, kg, %.
          </small>
        </div>
        <p>Ejemplo: {formatNumber(SAMPLE, settings)}</p>
      </Form>
    </Dialog>
  );
}

function ArchiveDialog({ boardId, column, opener, close }: PanelProps) {
  const refresh = useRefreshColumns(boardId);
  // Archiving removes the opener: the "+" of the same header stays. Looked up
  // while the opener is still in that header.
  const [fallback] = useState(
    () =>
      opener.closest('tr')?.querySelector<HTMLElement>('.column-add button') ??
      null,
  );
  return (
    <Dialog
      title={'Archivar la columna «' + column.title + '»'}
      opener={opener}
      fallback={fallback}
      close={close}
    >
      <p>
        La columna y lo que las tareas tienen en ella dejarán de verse en el
        tablero. Una columna archivada no se puede recuperar desde esta
        aplicación.
      </p>
      <Form
        keys={[]}
        submit="Archivar columna"
        onSubmit={async () => {
          await deleteJson(columnPath(column)).catch(
            explained('No se pudo archivar la columna.'),
          );
          // Tasks filtered by this column are refused now; the board offers
          // to clear the filters.
          await refresh({ items: true });
          close();
        }}
      />
    </Dialog>
  );
}
