import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import {
  storedColumnValueSchema,
  type itemWithValuesSchema,
} from '@gab/shared';
import { describe, patchJson } from './api';
import {
  CellValue,
  settingsOf,
  UNKNOWN_PERSON,
  valueOf,
  type Column,
} from './cells';
import { groupItemsKey, itemKey, itemPath } from './keys';

export type Item = z.output<typeof itemWithValuesSchema>;
export const MAX_PEOPLE = 50;

// Names a field for one task, e.g. "Estado de «Tarea 1»".
export const fieldLabel = (column: Column, item: { name: string }) =>
  column.title + ' de «' + item.name + '»';

// Refetches the task and its group's rows, so the table and panel agree.
export async function refreshItem(
  client: QueryClient,
  boardId: string,
  item: { id: string; groupId: string },
) {
  await Promise.all([
    client.invalidateQueries({ queryKey: itemKey(item.id) }),
    client.invalidateQueries({
      queryKey: groupItemsKey(boardId, item.groupId),
    }),
  ]);
}

type EditorProps = {
  column: Column;
  item: Item;
  boardId: string;
  people: ReadonlyMap<string, string>;
  // Inline editors close after a save or a cancel and take focus on mount;
  // panel editors (no onClose) stay mounted and revert on Escape. byBlur
  // tells a close caused by focus leaving the editor.
  onClose?: (byBlur?: boolean) => void;
};

// Saves started by the editors of one panel, so an action such as archiving
// can wait for them. Each editor keeps its latest save until it is stored;
// a failed one stays (resolved to false) until the editor is reset.
export type PendingSaves = Map<object, Promise<boolean>>;
export const PendingSavesContext = createContext<PendingSaves | null>(null);

// Resolves true once every pending save, including ones started meanwhile,
// is stored; false as soon as one has failed.
export async function settleSaves(pending: PendingSaves) {
  while (pending.size > 0) {
    const results = await Promise.all(pending.values());
    if (!results.every(Boolean)) return false;
  }
  return true;
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function useSave({ column, item, boardId, onClose }: EditorProps) {
  const client = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [error, setMessage] = useState('');
  // A ref, not state, so a blur right after Enter cannot send twice.
  const busy = useRef(false);
  const pending = useContext(PendingSavesContext);
  const [key] = useState(() => ({}));
  useEffect(() => () => void pending?.delete(key), [pending, key]);
  // Clearing the message also forgets a failed save the user reset.
  const setError = (message: string) => {
    if (!message && !busy.current) pending?.delete(key);
    setMessage(message);
  };
  async function write(value: unknown, byBlur: boolean) {
    try {
      await patchJson(
        itemPath(item.id) + '/columns/' + encodeURIComponent(column.id),
        { value },
        storedColumnValueSchema,
      );
      await refreshItem(client, boardId, item);
      pending?.delete(key);
      onClose?.(byBlur);
      return true;
    } catch (e) {
      setMessage(
        describe(
          e,
          'No se pudo guardar «' +
            column.title +
            '». Revise el valor e inténtelo de nuevo.',
        ),
      );
      return false;
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  function save(value: unknown, byBlur = false) {
    if (busy.current) return;
    if (same(value, item.values[column.id])) {
      setError('');
      onClose?.(byBlur);
      return;
    }
    busy.current = true;
    setSaving(true);
    setMessage('');
    const result = write(value, byBlur);
    pending?.set(key, result);
    return result;
  }
  return { save, saving, error, setError, busy };
}

function Feedback({ saving, error }: { saving: boolean; error: string }) {
  return (
    <>
      {saving && (
        <span role="status" className="saving">
          Guardando…
        </span>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}

// Enter (or Ctrl/Cmd+Enter in a textarea) and blur commit; Escape cancels
// inline, or reverts a changed draft in the panel and otherwise lets the
// panel close.
function useDraft(
  props: EditorProps,
  original: string,
  toValue: (draft: string) => { value: unknown } | { invalid: string },
  multiline = false,
) {
  const [draft, setDraft] = useState(original);
  const state = useSave(props);
  const closing = useRef(false);
  const commit = (byBlur = false) => {
    const result = toValue(draft);
    if ('invalid' in result) state.setError(result.invalid);
    else void state.save(result.value, byBlur);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      state.setError('');
      if (props.onClose) {
        e.preventDefault();
        closing.current = true;
        props.onClose();
      } else if (draft !== original) {
        e.preventDefault();
        setDraft(original);
      }
    } else if (
      e.key === 'Enter' &&
      (!multiline || e.ctrlKey || e.metaKey) &&
      !e.nativeEvent.isComposing
    ) {
      e.preventDefault();
      commit();
    }
  };
  const onBlur = (e: FocusEvent) => {
    if (closing.current || state.busy.current) return;
    // Moving to the editor's own buttons (e.g. "Borrar fecha") is not a commit.
    const next = e.relatedTarget as Node | null;
    if (next && e.currentTarget.closest('.editor')?.contains(next)) return;
    commit(true);
  };
  const field = {
    'aria-label': fieldLabel(props.column, props.item),
    value: draft,
    readOnly: state.saving,
    autoFocus: !!props.onClose,
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
    onKeyDown,
    onBlur,
  };
  return { ...state, draft, setDraft, field };
}

const textValue = (draft: string) => ({ value: draft.trim() ? draft : null });

function TextEditor(props: EditorProps) {
  const type = props.column.type === 'long_text' ? 'long_text' : 'text';
  const original = valueOf(type, props.item.values[props.column.id]) ?? '';
  const multiline = type === 'long_text';
  const { field, saving, error } = useDraft(
    props,
    original,
    textValue,
    multiline,
  );
  return (
    <div className="editor">
      {multiline ? (
        <textarea {...field} rows={4} maxLength={20000} />
      ) : (
        <input {...field} maxLength={2000} />
      )}
      {multiline && <small>Pulse Ctrl+Intro para guardar.</small>}
      <Feedback saving={saving} error={error} />
    </div>
  );
}

function NumberEditor(props: EditorProps) {
  const number = valueOf('number', props.item.values[props.column.id])?.number;
  const decimals = settingsOf(props.column, 'number')?.decimals;
  const { field, saving, error } = useDraft(
    props,
    number === undefined ? '' : String(number),
    (draft) => {
      if (!draft.trim()) return { value: null };
      const parsed = Number(draft);
      return Number.isFinite(parsed)
        ? { value: { number: parsed } }
        : { invalid: 'Introduzca un número válido.' };
    },
  );
  return (
    <div className="editor">
      <input
        {...field}
        type="number"
        inputMode="decimal"
        step={
          decimals === undefined ? 'any' : (10 ** -decimals).toFixed(decimals)
        }
      />
      <Feedback saving={saving} error={error} />
    </div>
  );
}

function DateEditor(props: EditorProps) {
  const original =
    valueOf('date', props.item.values[props.column.id])?.date ?? '';
  const { field, draft, setDraft, saving, error, save } = useDraft(
    props,
    original,
    (date) => ({ value: date ? { date } : null }),
  );
  return (
    <div className="editor">
      <input {...field} type="date" />
      {(draft || original) && (
        <button
          type="button"
          className="secondary"
          disabled={saving}
          // Keeps focus in the input, so its blur does not close the editor first.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            // Drops a typed date too, so the next blur does not save it.
            setDraft('');
            void save(null);
          }}
        >
          Borrar fecha
        </button>
      )}
      <Feedback saving={saving} error={error} />
    </div>
  );
}

function StatusEditor(props: EditorProps) {
  const { column, item, onClose } = props;
  const labels = settingsOf(column, 'status')?.labels ?? [];
  const labelId = valueOf('status', item.values[column.id])?.labelId;
  const original = labels.some((l) => l.id === labelId) ? labelId! : '';
  const [draft, setDraft] = useState(original);
  const { save, saving, error, busy } = useSave(props);
  return (
    <div className="editor">
      <select
        aria-label={fieldLabel(column, item)}
        value={draft}
        autoFocus={!!onClose}
        aria-busy={saving}
        onChange={(e) => {
          if (busy.current) return;
          setDraft(e.target.value);
          void save(e.target.value ? { labelId: e.target.value } : null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && onClose) {
            e.preventDefault();
            onClose();
          }
        }}
        onBlur={() => {
          if (onClose && !busy.current && !error) onClose(true);
        }}
      >
        <option value="">Sin estado</option>
        {labels.map((label) => (
          <option key={label.id} value={label.id}>
            {label.name}
          </option>
        ))}
      </select>
      <Feedback saving={saving} error={error} />
    </div>
  );
}

function Checklist({
  props,
  options,
  selected,
  toValue,
  max,
}: {
  props: EditorProps;
  options: { id: string; label: string }[];
  selected: string[];
  toValue: (ids: string[]) => unknown;
  max?: number;
}) {
  const { column, item, onClose } = props;
  const [draft, setDraft] = useState(selected);
  const { save, saving, error, setError } = useSave(props);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (onClose) first.current?.focus();
  }, [onClose]);
  const dirty = !same([...draft].sort(), [...selected].sort());
  // Options order keeps the stored value stable regardless of click order.
  const commit = () => {
    if (!dirty) {
      setError('');
      onClose?.();
      return;
    }
    const ids = options.filter((o) => draft.includes(o.id)).map((o) => o.id);
    void save(ids.length ? toValue(ids) : null);
  };
  const cancel = () => {
    setError('');
    if (onClose) onClose();
    else setDraft(selected);
  };
  const full = max !== undefined && draft.length >= max;
  return (
    <fieldset
      className="editor checklist"
      aria-label={fieldLabel(column, item)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && (onClose || dirty)) {
          e.preventDefault();
          cancel();
        } else if (
          e.key === 'Enter' &&
          (e.target as HTMLElement).tagName === 'INPUT'
        ) {
          e.preventDefault();
          commit();
        }
      }}
    >
      <legend className="sr-only">{column.title}</legend>
      {options.length === 0 && <p>No hay opciones disponibles.</p>}
      {options.map((option, n) => {
        const checked = draft.includes(option.id);
        return (
          <label key={option.id} className="check">
            <input
              ref={n === 0 ? first : undefined}
              type="checkbox"
              checked={checked}
              disabled={saving || (!checked && full)}
              onChange={() =>
                setDraft(
                  checked
                    ? draft.filter((id) => id !== option.id)
                    : [...draft, option.id],
                )
              }
            />
            {option.label}
          </label>
        );
      })}
      {max !== undefined && <small>Máximo {max} personas.</small>}
      <div className="actions">
        <button type="button" disabled={saving} onClick={commit}>
          Guardar
        </button>
        {(onClose || dirty) && (
          <button
            type="button"
            className="secondary"
            disabled={saving}
            onClick={cancel}
          >
            Cancelar
          </button>
        )}
      </div>
      <Feedback saving={saving} error={error} />
    </fieldset>
  );
}

function PeopleEditor(props: EditorProps) {
  const selected =
    valueOf('people', props.item.values[props.column.id])?.userIds ?? [];
  // Assigned users who left the board stay listed so they can be removed.
  const options = [
    ...[...props.people].map(([id, name]) => ({ id, label: name })),
    ...selected
      .filter((id) => !props.people.has(id))
      .map((id) => ({ id, label: UNKNOWN_PERSON })),
  ];
  return (
    <Checklist
      props={props}
      options={options}
      selected={selected}
      max={MAX_PEOPLE}
      toValue={(userIds) => ({ userIds })}
    />
  );
}

function DropdownEditor(props: EditorProps) {
  const options = settingsOf(props.column, 'dropdown')?.options ?? [];
  const selected = (
    valueOf('dropdown', props.item.values[props.column.id])?.optionIds ?? []
  ).filter((id) => options.some((o) => o.id === id));
  return (
    <Checklist
      props={props}
      options={options}
      selected={selected}
      toValue={(optionIds) => ({ optionIds })}
    />
  );
}

export function ColumnEditor(props: EditorProps) {
  switch (props.column.type) {
    case 'text':
    case 'long_text':
      return <TextEditor {...props} />;
    case 'number':
      return <NumberEditor {...props} />;
    case 'date':
      return <DateEditor {...props} />;
    case 'status':
      return <StatusEditor {...props} />;
    case 'people':
      return <PeopleEditor {...props} />;
    case 'dropdown':
      return <DropdownEditor {...props} />;
    case 'files':
      return (
        <CellValue
          column={props.column}
          value={props.item.values[props.column.id]}
          people={props.people}
        />
      );
  }
}

// A table cell that shows its value as a button and swaps in the editor.
export function EditableCell(props: Omit<EditorProps, 'onClose'>) {
  const { column, item, people } = props;
  const [editing, setEditing] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (!editing && restoreFocus.current) {
      restoreFocus.current = false;
      button.current?.focus();
    }
  }, [editing]);
  const value = (
    <CellValue
      column={column}
      value={item.values[column.id]}
      people={people}
      itemId={item.id}
    />
  );
  if (column.type === 'files')
    return <span className="cell-value">{value}</span>;
  if (editing)
    return (
      <div ref={box} className="cell-editing">
        <ColumnEditor
          {...props}
          onClose={(byBlur) => {
            // Only a close from inside the editor (Escape, Enter, Guardar)
            // returns focus; focus that already moved on stays there.
            restoreFocus.current =
              !byBlur && !!box.current?.contains(document.activeElement);
            setEditing(false);
          }}
        />
      </div>
    );
  return (
    <button
      ref={button}
      type="button"
      className="cell-button"
      aria-label={'Editar ' + fieldLabel(column, item)}
      onClick={() => setEditing(true)}
    >
      {value}
    </button>
  );
}
