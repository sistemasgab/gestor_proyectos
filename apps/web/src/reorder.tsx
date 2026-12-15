import {
  createContext,
  useContext,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useDndContext,
  useDroppable,
  useSensor,
  useSensors,
  type Active,
  type Announcements,
  type DragEndEvent,
  type DraggableAttributes,
  type DraggableSyntheticListeners,
  type Over,
  type ScreenReaderInstructions,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useQueryClient, type InfiniteData } from '@tanstack/react-query';
import type { z } from 'zod';
import {
  groupSchema,
  itemSchema,
  type itemPageSchema,
  type placementSchema,
} from '@gab/shared';
import { describe, Failure, patchJson } from './api';
import type { Item } from './editors';
import {
  boardItemsKey,
  boardKey,
  groupItemsKey,
  itemKey,
  itemPath,
} from './keys';

// Drag-and-drop reorder of items (within and across groups) and of groups.
//
// Placement always names a single anchor: the visible neighbour above
// (`afterId`) or, at the top, the one below (`beforeId`). The API requires two
// anchors to be adjacent among all active siblings, which a filtered or
// partially loaded list cannot guarantee; one visible anchor is always valid.
// That is why reordering stays allowed while search or filters are active.

type Group = z.output<typeof groupSchema>;
type Pages = InfiniteData<z.output<typeof itemPageSchema>, string | null>;
type Placement = z.input<typeof placementSchema>;
type DragData =
  | { type: 'item'; name: string; groupId: string }
  | { type: 'group'; name: string }
  // A group heading accepts items, for empty, collapsed or filtered groups.
  | { type: 'zone'; name: string; groupId: string };
// The board's search and filters (as sent), the tail of each items query key.
export type View = { q: string | undefined; filter: string | undefined };

export const itemsQueryKey = (boardId: string, groupId: string, view: View) => [
  ...groupItemsKey(boardId, groupId),
  { q: view.q, filter: view.filter },
];
const groupsKey = (boardId: string) => [...boardKey(boardId), 'groups'];
const dataOf = (node: Active | Over | null) =>
  node?.data.current as DragData | undefined;

export function placementAt(list: { id: string }[], index: number) {
  if (index > 0) return { afterId: list[index - 1]!.id };
  const next = list[index + 1];
  return next ? { beforeId: next.id } : undefined;
}

// Writes rows back into the loaded pages, keeping their cursors; the last
// page absorbs a removed or added row.
function rewrite(data: Pages, rows: Item[]): Pages {
  let offset = 0;
  const last = data.pages.length - 1;
  return {
    ...data,
    pages: data.pages.map((page, n) => {
      const end = n === last ? rows.length : offset + page.items.length;
      const items = rows.slice(offset, end);
      offset = end;
      return { ...page, items };
    }),
  };
}
const rowsOf = (data: Pages | undefined) =>
  data?.pages.flatMap((p) => p.items) ?? [];
const loadedToEnd = (data: Pages | undefined) =>
  Boolean(data && !data.pages.at(-1)?.nextCursor);
// A 401 has already cleared the whole cache (session ended): rolling back or
// refetching would only write stale rows into it.
const sessionEnded = (e: unknown) => e instanceof Failure && e.status === 401;

const kind = (type: DragData['type']) =>
  type === 'group' ? 'el grupo' : 'la tarea';
const announcements: Announcements = {
  onDragStart: ({ active }) => {
    const a = dataOf(active)!;
    return 'Tomó ' + kind(a.type) + ' «' + a.name + '».';
  },
  onDragOver: ({ active, over }) => {
    const a = dataOf(active)!;
    const o = dataOf(over);
    return o
      ? (a.type === 'group' ? 'El grupo' : 'La tarea') +
          ' «' +
          a.name +
          '» se movió sobre «' +
          o.name +
          '».'
      : 'Ya no está sobre un lugar donde soltar.';
  },
  onDragEnd: ({ active, over }) => {
    const a = dataOf(active)!;
    const o = dataOf(over);
    return (
      'Soltó ' +
      kind(a.type) +
      ' «' +
      a.name +
      '»' +
      (o ? ' sobre «' + o.name + '».' : '.')
    );
  },
  onDragCancel: ({ active }) =>
    'Canceló el movimiento de «' + dataOf(active)!.name + '».',
};
const screenReaderInstructions: ScreenReaderInstructions = {
  draggable:
    'Para mover, presione Espacio o Intro. Use las flechas arriba y abajo para ' +
    'elegir la nueva posición, Espacio o Intro para soltar y Escape para cancelar.',
};

export function BoardReorder({
  boardId,
  view,
  groups,
  children,
}: {
  boardId: string;
  view: View;
  groups: Group[];
  children: ReactNode;
}) {
  const client = useQueryClient();
  const [error, setError] = useState('');
  // One move at a time per board: a later PATCH or rollback must not race an
  // earlier one. Released once the move's refetch has settled.
  const busy = useRef(false);
  const sensors = useSensors(
    // A small distance keeps clicks on the handle from starting a drag.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  async function moveGroup(id: string, overId: string) {
    const key = groupsKey(boardId);
    const before = client.getQueryData<Group[]>(key);
    const from = before?.findIndex((g) => g.id === id) ?? -1;
    const to = before?.findIndex((g) => g.id === overId) ?? -1;
    if (!before || from < 0 || to < 0) return;
    const next = arrayMove(before, from, to);
    const placement = placementAt(next, to);
    if (!placement) return;
    await client.cancelQueries({ queryKey: key });
    client.setQueryData(key, next);
    let ended = false;
    try {
      await patchJson(
        '/v1/groups/' + encodeURIComponent(id),
        { placement },
        groupSchema,
      );
    } catch (e) {
      ended = sessionEnded(e);
      if (ended) return;
      client.setQueryData(key, before);
      setError(describe(e, 'No se pudo mover el grupo.'));
    } finally {
      // Item cursors carry the group position, so every group's loaded pages
      // are refetched from the first one.
      if (!ended)
        await Promise.all(
          [key, boardItemsKey(boardId)].map((queryKey) =>
            client.invalidateQueries({ queryKey }),
          ),
        );
    }
  }

  async function moveItem(
    id: string,
    source: string,
    target: string,
    overId: string | null,
  ) {
    const sourceKey = itemsQueryKey(boardId, source, view);
    const targetKey = itemsQueryKey(boardId, target, view);
    const sourceData = client.getQueryData<Pages>(sourceKey);
    const targetData = client.getQueryData<Pages>(targetKey);
    const sourceRows = rowsOf(sourceData);
    const from = sourceRows.findIndex((r) => r.id === id);
    if (!sourceData || from < 0) return;
    let body: { groupId?: string; placement?: Placement };
    let nextSource: Item[];
    let nextTarget: Item[] | undefined;
    if (source === target && !overId) {
      // Dropped on its own heading: appended, shown now only when the last
      // row is loaded (and nothing to do if it already is that row).
      const loaded = loadedToEnd(sourceData);
      if (loaded && from === sourceRows.length - 1) return;
      body = { placement: {} };
      nextSource = loaded
        ? [...sourceRows.filter((r) => r.id !== id), sourceRows[from]!]
        : sourceRows;
    } else if (source === target) {
      const to = sourceRows.findIndex((r) => r.id === overId);
      if (to < 0) return;
      nextSource = arrayMove(sourceRows, from, to);
      const placement = placementAt(nextSource, to);
      if (!placement) return;
      body = { placement };
    } else {
      const moved = { ...sourceRows[from]!, groupId: target };
      nextSource = sourceRows.filter((r) => r.id !== id);
      const targetRows = rowsOf(targetData);
      if (overId) {
        const at = targetRows.findIndex((r) => r.id === overId);
        if (at < 0) return;
        nextTarget = [
          ...targetRows.slice(0, at),
          moved,
          ...targetRows.slice(at),
        ];
        body = { groupId: target, placement: placementAt(nextTarget, at) };
      } else {
        // Appended: shown now only when the target's last row is loaded.
        body = { groupId: target };
        if (loadedToEnd(targetData)) nextTarget = [...targetRows, moved];
      }
    }
    const keys = [sourceKey, targetKey];
    await Promise.all(
      keys.map((queryKey) => client.cancelQueries({ queryKey })),
    );
    client.setQueryData(sourceKey, rewrite(sourceData, nextSource));
    if (targetData && nextTarget)
      client.setQueryData(targetKey, rewrite(targetData, nextTarget));
    let ended = false;
    try {
      await patchJson(itemPath(id), body, itemSchema);
    } catch (e) {
      ended = sessionEnded(e);
      if (ended) return;
      client.setQueryData(sourceKey, sourceData);
      if (targetData && source !== target)
        client.setQueryData(targetKey, targetData);
      setError(describe(e, 'No se pudo mover la tarea.'));
    } finally {
      if (!ended)
        await Promise.all(
          [
            groupItemsKey(boardId, source),
            groupItemsKey(boardId, target),
            itemKey(id),
          ].map((queryKey) => client.invalidateQueries({ queryKey })),
        );
    }
  }

  function serialized(move: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    void move().finally(() => {
      busy.current = false;
    });
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    const a = dataOf(active);
    const o = dataOf(over);
    if (!a || !o || !over || active.id === over.id) return;
    const id = String(active.id);
    if (a.type === 'group' && o.type === 'group')
      serialized(() => moveGroup(id, String(over.id)));
    else if (a.type === 'item' && o.type !== 'group')
      serialized(() =>
        moveItem(
          id,
          a.groupId,
          o.groupId,
          o.type === 'item' ? String(over.id) : null,
        ),
      );
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      accessibility={{ announcements, screenReaderInstructions }}
      onDragStart={() => setError('')}
      onDragEnd={onDragEnd}
    >
      {error && <p role="alert">{error}</p>}
      <SortableContext
        items={groups.map((g) => g.id)}
        strategy={verticalListSortingStrategy}
      >
        {children}
      </SortableContext>
    </DndContext>
  );
}

const roleDescription = 'elemento reordenable';
// Items accept only items, groups only groups.
const useDragging = () => dataOf(useDndContext().active)?.type;
const moving = (transform: Parameters<typeof CSS.Translate.toString>[0]) =>
  CSS.Translate.toString(transform);

type Handle = {
  setActivator: (node: HTMLElement | null) => void;
  attributes: DraggableAttributes;
  listeners: DraggableSyntheticListeners;
};
export function DragHandle({
  label,
  setActivator,
  attributes,
  listeners,
}: Handle & { label: string }) {
  return (
    <button
      type="button"
      ref={setActivator}
      className="secondary drag-handle"
      {...attributes}
      {...listeners}
      aria-label={label}
    >
      <svg
        aria-hidden="true"
        width="12"
        height="18"
        viewBox="0 0 12 18"
        fill="currentColor"
      >
        {[3, 9].map((cx) =>
          [3, 9, 15].map((cy) => (
            <circle key={cx + '-' + cy} cx={cx} cy={cy} r="1.6" />
          )),
        )}
      </svg>
    </button>
  );
}

// Group section: sortable among groups, and its heading a drop zone for items.
export function useGroupDrag(group: Group, enabled: boolean) {
  const dragging = useDragging();
  const {
    setNodeRef,
    setActivatorNodeRef,
    attributes,
    listeners,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: group.id,
    data: { type: 'group', name: group.name } satisfies DragData,
    attributes: { roleDescription },
    disabled: { draggable: !enabled, droppable: dragging === 'item' },
  });
  const zone = useDroppable({
    id: 'zone:' + group.id,
    data: {
      type: 'zone',
      name: group.name,
      groupId: group.id,
    } satisfies DragData,
    disabled: dragging !== 'item',
  });
  const style: CSSProperties = { transform: moving(transform), transition };
  const handle: Handle | undefined = enabled
    ? { setActivator: setActivatorNodeRef, attributes, listeners }
    : undefined;
  return {
    setNode: setNodeRef,
    style,
    isDragging,
    handle,
    setZone: zone.setNodeRef,
    zoneOver: zone.isOver,
  };
}

export function SortableItems({
  items,
  children,
}: {
  items: Item[];
  children: ReactNode;
}) {
  return (
    <SortableContext
      items={items.map((i) => i.id)}
      strategy={verticalListSortingStrategy}
    >
      {children}
    </SortableContext>
  );
}

const RowHandle = createContext<Handle | undefined>(undefined);
export function SortableRow({
  item,
  enabled,
  children,
}: {
  item: Item;
  enabled: boolean;
  children: ReactNode;
}) {
  const dragging = useDragging();
  const {
    setNodeRef,
    setActivatorNodeRef,
    attributes,
    listeners,
    transform,
    transition,
    isDragging,
    isOver,
  } = useSortable({
    id: item.id,
    data: {
      type: 'item',
      name: item.name,
      groupId: item.groupId,
    } satisfies DragData,
    attributes: { roleDescription },
    disabled: { draggable: !enabled, droppable: dragging === 'group' },
  });
  const className = isDragging
    ? 'dragging'
    : isOver
      ? 'drop-target'
      : undefined;
  return (
    <tr
      ref={setNodeRef}
      className={className}
      style={{ transform: moving(transform), transition }}
    >
      <RowHandle.Provider
        value={
          enabled
            ? { setActivator: setActivatorNodeRef, attributes, listeners }
            : undefined
        }
      >
        {children}
      </RowHandle.Provider>
    </tr>
  );
}
// The row's handle, rendered in its name cell.
export function ItemHandle({ name }: { name: string }) {
  const handle = useContext(RowHandle);
  return handle ? (
    <DragHandle label={'Mover «' + name + '»'} {...handle} />
  ) : null;
}
