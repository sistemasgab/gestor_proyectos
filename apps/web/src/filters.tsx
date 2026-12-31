import { useEffect, useEffectEvent, useId, useState } from 'react';
import { z } from 'zod';
import { itemFiltersSchema, type ItemFilter } from '@gab/shared';
import {
  fillStyle,
  formatDate,
  settingsOf,
  UNKNOWN_PERSON,
  type Column,
} from './cells';
import { FilterIcon, PlusIcon, SearchIcon, TrashIcon } from './icons';

// Board search params. `filter` is kept parsed: the router writes it to the
// URL as the JSON array of clauses the API takes in its `filter` query.
export type BoardSearch = {
  q?: string | undefined;
  filter?: ItemFilter[] | undefined;
};
type Op = ItemFilter['op'];

export const MAX_FILTERS = 10;
const SEARCH_DELAY_MS = 300;
const ME = 'me';
const UNKNOWN_VALUE = 'Valor no disponible';
const query = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((s) => !s.includes('\0'));

// Invalid values are dropped rather than thrown, so a stale or hand-edited
// link still opens the board.
export function validateBoardSearch(v: Record<string, unknown>): BoardSearch {
  // The router parses JSON-looking values, so `?q=12` arrives as a number.
  const q = query.safeParse(typeof v.q === 'number' ? String(v.q) : v.q);
  let raw = v.filter;
  if (typeof raw === 'string')
    try {
      raw = JSON.parse(raw) as unknown;
    } catch {
      raw = undefined;
    }
  const filter = itemFiltersSchema.safeParse(raw);
  // Explicit undefined: the router keeps raw keys a validator leaves out.
  return {
    q: q.success ? q.data : undefined,
    filter: filter.success && filter.data.length > 0 ? filter.data : undefined,
  };
}

const OP_LABELS: Record<Op, string> = {
  any_of: 'es cualquiera de',
  contains: 'contiene',
  on: 'es el',
  before: 'antes del',
  after: 'después del',
  eq: 'es igual a',
  lt: 'menor que',
  gt: 'mayor que',
  is_empty: 'está vacío',
  is_not_empty: 'no está vacío',
};
const EMPTINESS: Op[] = ['is_empty', 'is_not_empty'];
const opsFor = (column: Column): Op[] => {
  switch (column.type) {
    case 'text':
    case 'long_text':
      return ['contains', ...EMPTINESS];
    case 'status':
    case 'dropdown':
    case 'people':
      return ['any_of', ...EMPTINESS];
    case 'date':
      return ['on', 'before', 'after', ...EMPTINESS];
    case 'number':
      return ['eq', 'lt', 'gt', ...EMPTINESS];
    default:
      return [];
  }
};
export const filterable = (columns: Column[]) =>
  columns.filter((column) => opsFor(column).length > 0);

// `color` is set for status labels, whose chips keep the label color.
type Option = { id: string; label: string; color?: string };
function choices(
  column: Column,
  people: ReadonlyMap<string, string>,
): Option[] {
  switch (column.type) {
    case 'status':
      return (settingsOf(column, 'status')?.labels ?? []).map((l) => ({
        id: l.id,
        label: l.name,
        color: l.color,
      }));
    case 'dropdown':
      return settingsOf(column, 'dropdown')?.options ?? [];
    case 'people':
      return [
        { id: ME, label: 'Yo' },
        ...[...people].map(([id, name]) => ({ id, label: name })),
      ];
    default:
      return [];
  }
}

// The values of a clause as shown to the user, one entry per value.
function filterValues(
  clause: ItemFilter,
  column: Column | undefined,
  people: ReadonlyMap<string, string>,
): { label: string; color?: string }[] {
  switch (clause.op) {
    case 'any_of': {
      const options = column ? choices(column, people) : [];
      return clause.value.map(
        (id) =>
          options.find((o) => o.id === id) ?? {
            // The column or the label may be gone since the filter was made.
            label: column?.type === 'people' ? UNKNOWN_PERSON : UNKNOWN_VALUE,
          },
      );
    }
    case 'contains':
      return [{ label: '«' + clause.value + '»' }];
    case 'on':
    case 'before':
    case 'after':
      return [{ label: formatDate(clause.value) }];
    case 'eq':
    case 'lt':
    case 'gt':
      return [{ label: String(clause.value) }];
    default:
      return [];
  }
}

export function describeFilter(
  clause: ItemFilter,
  columns: Column[],
  people: ReadonlyMap<string, string>,
) {
  const column = columns.find((c) => c.id === clause.columnId);
  const subject =
    (column?.title ?? 'Columna no disponible') + ' ' + OP_LABELS[clause.op];
  const labels = filterValues(clause, column, people).map((v) => v.label);
  if (labels.length === 0) return subject;
  return clause.op === 'any_of'
    ? subject + ': ' + labels.join(', ')
    : subject + ' ' + labels[0];
}

export function FilterBar({
  search,
  columns,
  people,
  invalid,
  onChange,
}: {
  search: BoardSearch;
  columns: Column[];
  people: ReadonlyMap<string, string>;
  // The API rejected the current filters (e.g. a column was archived).
  invalid: boolean;
  onChange: (next: BoardSearch) => void;
}) {
  const clauses = search.filter ?? [];
  const ids = { panel: useId(), title: useId() };
  // The panel starts open on a link that already carries filters.
  const [open, setOpen] = useState(clauses.length > 0);
  const [adding, setAdding] = useState(false);
  // Bumped by "Quitar filtros" to drop a search still being typed, even when
  // the URL search itself does not change.
  const [resets, setResets] = useState(0);
  const full = clauses.length >= MAX_FILTERS;
  const setFilter = (filter: ItemFilter[]) =>
    onChange({ ...search, filter: filter.length > 0 ? filter : undefined });
  const clear = () => {
    setResets(resets + 1);
    onChange({});
  };
  const togglePanel = () => {
    // With nothing to list, the panel opens on a new clause.
    setAdding(!open && clauses.length === 0);
    setOpen(!open);
  };
  return (
    <div
      role="search"
      aria-label="Buscar y filtrar tareas"
      className="filter-bar"
    >
      <div className="filter-row">
        <SearchInput
          key={resets}
          value={search.q}
          onChange={(q) => onChange({ ...search, q })}
        />
        <button
          type="button"
          className={
            open || clauses.length > 0 ? 'tool-button selected' : 'tool-button'
          }
          aria-expanded={open}
          aria-controls={open ? ids.panel : undefined}
          onClick={togglePanel}
        >
          <FilterIcon />
          Filtrar
          {clauses.length > 0 && (
            <>
              <span aria-hidden="true"> / {clauses.length}</span>
              <span className="sr-only">
                , {clauses.length}{' '}
                {clauses.length === 1 ? 'filtro activo' : 'filtros activos'}
              </span>
            </>
          )}
        </button>
        {(clauses.length > 0 || search.q) && (
          <button type="button" className="tool-button" onClick={clear}>
            Quitar filtros
          </button>
        )}
      </div>
      {invalid && (
        <div role="alert" className="filter-invalid">
          <p>Algunos filtros ya no son válidos.</p>
          <button type="button" onClick={clear}>
            Quitar filtros
          </button>
        </div>
      )}
      {open && (
        <div
          id={ids.panel}
          role="group"
          aria-labelledby={ids.title}
          className="filter-panel"
        >
          <p id={ids.title} className="filter-title">
            Filtros
          </p>
          {clauses.length > 0 && (
            <ul className="filter-list" aria-label="Filtros activos">
              {clauses.map((clause, n) => {
                const column = columns.find((c) => c.id === clause.columnId);
                const text = describeFilter(clause, columns, people);
                // Read as one sentence; the parts are its visual layout.
                return (
                  <li key={n} className="filter-clause">
                    <span className="filter-lead" aria-hidden="true">
                      {n === 0 ? 'Donde' : 'Y'}
                    </span>
                    <span className="sr-only">{text}</span>
                    <span className="filter-part" aria-hidden="true">
                      {column?.title ?? 'Columna no disponible'}
                    </span>
                    <span className="filter-part" aria-hidden="true">
                      {OP_LABELS[clause.op]}
                    </span>
                    <span className="filter-values" aria-hidden="true">
                      {filterValues(clause, column, people).map((value, i) => (
                        <span
                          key={i}
                          className="filter-value"
                          style={fillStyle(value.color)}
                        >
                          {value.label}
                        </span>
                      ))}
                    </span>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={'Quitar filtro «' + text + '»'}
                      onClick={() =>
                        setFilter(clauses.filter((_, i) => i !== n))
                      }
                    >
                      <TrashIcon />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {adding && !full && (
            <FilterBuilder
              lead={clauses.length === 0 ? 'Donde' : 'Y'}
              columns={filterable(columns)}
              people={people}
              onCancel={() => setAdding(false)}
              onAdd={(clause) => {
                setAdding(false);
                setFilter([...clauses, clause]);
              }}
            />
          )}
          <div className="filter-foot">
            <button
              type="button"
              className="tool-button"
              disabled={full}
              aria-expanded={adding}
              onClick={() => setAdding(!adding)}
            >
              <PlusIcon />
              Agregar filtro
            </button>
            <small>
              {full
                ? 'Máximo ' + MAX_FILTERS + ' filtros.'
                : clauses.length + ' de ' + MAX_FILTERS + ' filtros'}
            </small>
          </div>
        </div>
      )}
    </div>
  );
}

// Keeps typing local and publishes it after a pause; a change of the URL
// value from elsewhere replaces the draft, and a new `key` (from "Quitar
// filtros") discards it along with its pending publish.
function SearchInput({
  value,
  onChange,
}: {
  value: string | undefined;
  onChange: (q: string | undefined) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(value ?? '');
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    setDraft(value ?? '');
  }
  // Re-renders of the board must not restart the pause.
  const publish = useEffectEvent((next: string | undefined) => onChange(next));
  useEffect(() => {
    const next = draft.trim() || undefined;
    if (next === value) return;
    const timer = setTimeout(() => publish(next), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [draft, value]);
  return (
    <div className="filter-search">
      <label htmlFor={id} className="sr-only">
        Buscar tareas
      </label>
      <SearchIcon />
      <input
        id={id}
        type="search"
        placeholder="Buscar tareas"
        maxLength={200}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
    </div>
  );
}

function FilterBuilder({
  lead,
  columns,
  people,
  onAdd,
  onCancel,
}: {
  // The word that joins this clause to the ones above it.
  lead: string;
  columns: Column[];
  people: ReadonlyMap<string, string>;
  onAdd: (clause: ItemFilter) => void;
  onCancel: () => void;
}) {
  const ids = { column: useId(), op: useId(), value: useId() };
  const [chosenId, setChosenId] = useState('');
  // Columns can be added or archived while the builder is open.
  const column = columns.find((c) => c.id === chosenId) ?? columns[0];
  const ops = column ? opsFor(column) : [];
  const [chosenOp, setOp] = useState<Op | ''>('');
  const op = chosenOp && ops.includes(chosenOp) ? chosenOp : ops[0];
  const [text, setText] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState('');
  if (!column || !op)
    return <p className="filter-note">No hay columnas para filtrar.</p>;
  const columnId = column.id;
  const options = choices(column, people);
  const submit = () => {
    const value =
      op === 'any_of'
        ? selected.filter((id) => options.some((o) => o.id === id))
        : op === 'eq' || op === 'lt' || op === 'gt'
          ? text.trim() === ''
            ? NaN
            : Number(text)
          : op === 'contains'
            ? text.trim()
            : text;
    const clause = EMPTINESS.includes(op)
      ? { columnId, op }
      : { columnId, op, value };
    const parsed = itemFiltersSchema.element.safeParse(clause);
    if (!parsed.success || (op === 'contains' && value === ''))
      return setError('Complete el valor del filtro.');
    onAdd(parsed.data);
  };
  return (
    <form
      className="filter-clause filter-builder"
      aria-label="Nuevo filtro"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <span className="filter-lead" aria-hidden="true">
        {lead}
      </span>
      <div className="filter-field">
        <label htmlFor={ids.column} className="sr-only">
          Columna
        </label>
        <select
          id={ids.column}
          value={columnId}
          onChange={(e) => {
            setChosenId(e.target.value);
            setSelected([]);
            setText('');
            setError('');
          }}
        >
          {columns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
      </div>
      <div className="filter-field">
        <label htmlFor={ids.op} className="sr-only">
          Condición
        </label>
        <select
          id={ids.op}
          value={op}
          onChange={(e) => {
            setOp(e.target.value as Op);
            setError('');
          }}
        >
          {ops.map((o) => (
            <option key={o} value={o}>
              {OP_LABELS[o]}
            </option>
          ))}
        </select>
      </div>
      {op === 'any_of' ? (
        <fieldset className="filter-options">
          <legend className="sr-only">Valores</legend>
          {options.length === 0 && <p>No hay opciones disponibles.</p>}
          {options.map((option) => {
            const checked = selected.includes(option.id);
            return (
              <label
                key={option.id}
                className="check filter-value"
                style={checked ? fillStyle(option.color) : undefined}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() =>
                    setSelected(
                      checked
                        ? selected.filter((s) => s !== option.id)
                        : [...selected, option.id],
                    )
                  }
                />
                {option.label}
              </label>
            );
          })}
        </fieldset>
      ) : EMPTINESS.includes(op) ? null : (
        <div className="filter-field filter-grow">
          <label htmlFor={ids.value} className="sr-only">
            Valor
          </label>
          <input
            id={ids.value}
            type={
              column.type === 'date'
                ? 'date'
                : column.type === 'number'
                  ? 'number'
                  : 'text'
            }
            step={column.type === 'number' ? 'any' : undefined}
            placeholder="Valor"
            maxLength={200}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
      )}
      <div className="actions">
        <button type="submit">Aplicar filtro</button>
        <button type="button" className="tool-button" onClick={onCancel}>
          Cancelar
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
