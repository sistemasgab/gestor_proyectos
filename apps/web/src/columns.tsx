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
import { useQueryClient } from '@tanstack/react-query';
import { columnSchema, type ColumnType } from '@gab/shared';
import {
  describe,
  Failure,
  patchJson,
  postJson,
  useIdempotentAction,
} from './api';
import { fillStyle, settingsOf, type Column } from './cells';
import { Dialog, Popover } from './dialog';
import { Form, UserMessage } from './forms';
import {
  CalendarIcon,
  FileIcon,
  HashIcon,
  ListIcon,
  PaperclipIcon,
  PlusIcon,
  SearchIcon,
  StatusIcon,
  TextIcon,
  TrashIcon,
  UsersIcon,
} from './icons';
import { boardKey } from './keys';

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
// The label colors of the demo board.
const defaultLabels = () =>
  [
    { name: 'En curso', color: '#fdab3d' },
    { name: 'Listo', color: '#00c875' },
    { name: 'Detenido', color: '#df2f4a' },
  ].map((label) => ({ id: crypto.randomUUID(), ...label }));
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
  return async () => {
    await client.invalidateQueries({
      queryKey: [...boardKey(boardId), 'columns'],
    });
    await rendered();
  };
}

type Panel = {
  // The id and element of the button that opened it.
  id: string;
  opener: HTMLElement;
} & ({ kind: 'add' } | { kind: 'entries'; column: Column });
type Tools = {
  openId: string | undefined;
  add: (id: string, event: MouseEvent<HTMLElement>) => void;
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
      {enabled && panel?.kind === 'entries' && (
        <OptionsDialog
          boardId={boardId}
          column={panel.column}
          opener={panel.opener}
          close={close}
        />
      )}
    </ToolsContext>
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

function OptionsDialog({
  boardId,
  column,
  opener,
  close,
}: {
  boardId: string;
  column: Column;
  opener: HTMLElement;
  close: () => void;
}) {
  const refresh = useRefreshColumns(boardId);
  const [options, setOptions] = useState(
    () => settingsOf(column, 'dropdown')?.options ?? [],
  );
  const list = useRef<HTMLUListElement>(null);
  // The row whose name takes focus after the next render.
  const focusRow = useRef<number>(undefined);
  useEffect(() => {
    if (focusRow.current === undefined) return;
    list.current?.querySelectorAll('input')[focusRow.current]?.focus();
    focusRow.current = undefined;
  });
  return (
    <Dialog
      title={'Opciones de «' + column.title + '»'}
      opener={opener}
      close={close}
    >
      <Form
        keys={[]}
        submit="Guardar"
        onSubmit={async () => {
          const named = options.map((o) => ({ ...o, label: o.label.trim() }));
          if (named.some((o) => !o.label))
            throw new UserMessage('Escriba el nombre de cada opción.');
          await patchJson(
            '/v1/columns/' + encodeURIComponent(column.id),
            { settings: { options: named } },
            columnSchema,
          ).catch((e: unknown) => {
            throw new UserMessage(
              explain(e, 'No se pudieron guardar las opciones.'),
            );
          });
          await refresh();
          close();
        }}
      >
        <div>
          <ul ref={list} className="entries">
            {options.map((option, n) => (
              <li key={option.id}>
                <input
                  aria-label={'Opción ' + (n + 1)}
                  maxLength={255}
                  value={option.label}
                  onChange={(e) =>
                    setOptions(
                      options.map((o) =>
                        o === option ? { ...o, label: e.target.value } : o,
                      ),
                    )
                  }
                />
                <button
                  type="button"
                  aria-label={'Quitar opción ' + (n + 1)}
                  onClick={() => {
                    focusRow.current = Math.max(0, n - 1);
                    setOptions(options.filter((o) => o !== option));
                  }}
                >
                  <TrashIcon />
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              focusRow.current = options.length;
              setOptions([...options, { id: crypto.randomUUID(), label: '' }]);
            }}
          >
            <PlusIcon />
            Agregar opción
          </button>
        </div>
      </Form>
    </Dialog>
  );
}
