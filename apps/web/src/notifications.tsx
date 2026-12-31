import { useEffect, useId, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import {
  queryOptions,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  notificationPageSchema,
  notificationSchema,
  unreadCountSchema,
} from '@gab/shared';
import type { z } from 'zod';
import { describe, Failure, getJson, patchJson } from './api';
import { LoadError, Loading } from './boards';
import { BellIcon } from './icons';

type Notification = z.output<typeof notificationSchema>;
const NOTIFICATIONS = '/v1/notifications';
// Every notification query (the count and both lists) lives under this key,
// so one invalidation after a write refreshes all of them.
const notificationsKey = ['notifications'];
const unreadCountQuery = queryOptions({
  queryKey: [...notificationsKey, 'unread-count'],
  queryFn: () => getJson(NOTIFICATIONS + '/unread-count', unreadCountSchema),
  // Modest polling: once a minute and whenever the window regains focus.
  refetchInterval: 60_000,
  refetchOnWindowFocus: true,
});

// read-all answers 204 with no body, which the JSON helpers cannot parse; the
// session-expiry contract of api.ts is kept by hand.
async function markAllRead() {
  const res = await fetch(NOTIFICATIONS + '/read-all', {
    method: 'POST',
    credentials: 'include',
  });
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new Event('session-ended'));
    throw new Failure(res.status);
  }
}
const markRead = (id: string, read: boolean) =>
  patchJson(
    NOTIFICATIONS + '/' + encodeURIComponent(id),
    { read },
    notificationSchema,
  );

const sentence: Record<Notification['type'], string> = {
  assigned: 'Le asignaron',
  commented: 'Nuevo comentario en',
};
const dateFormat = new Intl.DateTimeFormat('es', { dateStyle: 'medium' });
const fullFormat = new Intl.DateTimeFormat('es', {
  dateStyle: 'medium',
  timeStyle: 'short',
});
// Recent entries read as "hace 5 min"; anything older than a week as a date.
function shortTime(iso: string, now = Date.now()) {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return 'Ahora';
  if (minutes < 60) return 'hace ' + minutes + ' min';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return 'hace ' + hours + ' h';
  const days = Math.floor(hours / 24);
  if (days < 7) return 'hace ' + days + ' d';
  return dateFormat.format(new Date(iso));
}

function Entry({
  entry,
  onOpen,
  onToggle,
  busy,
}: {
  entry: Notification;
  onOpen: () => void;
  onToggle: () => void;
  busy: boolean;
}) {
  const unread = !entry.readAt;
  return (
    <li className={unread ? 'notification unread' : 'notification'}>
      <Link
        className="notification-link"
        to="/boards/$boardId/items/$itemId"
        params={{ boardId: entry.boardId, itemId: entry.itemId }}
        onClick={onOpen}
      >
        {unread && <span className="sr-only">No leída. </span>}
        <span className="notification-text">
          {sentence[entry.type]} <b>{entry.itemName}</b>
        </span>
        <time
          dateTime={entry.createdAt}
          title={fullFormat.format(new Date(entry.createdAt))}
        >
          {shortTime(entry.createdAt)}
        </time>
      </Link>
      <button
        type="button"
        className="notification-dot"
        aria-label={
          (unread ? 'Marcar como leída: ' : 'Marcar como no leída: ') +
          entry.itemName
        }
        title={unread ? 'Marcar como leída' : 'Marcar como no leída'}
        disabled={busy}
        onClick={onToggle}
      >
        <span aria-hidden="true" />
      </button>
    </li>
  );
}

function NotificationList({
  close,
  headingId,
}: {
  close: () => void;
  headingId: string;
}) {
  const client = useQueryClient();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const feed = useInfiniteQuery({
    queryKey: [...notificationsKey, 'list', unreadOnly],
    queryFn: ({ pageParam }) =>
      getJson(NOTIFICATIONS, notificationPageSchema, {
        cursor: pageParam,
        unread: unreadOnly ? 'true' : null,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const count = useQuery(unreadCountQuery);
  const entries = feed.data?.pages.flatMap((page) => page.items) ?? [];
  const refresh = () =>
    client.invalidateQueries({ queryKey: notificationsKey });
  async function write(action: () => Promise<unknown>) {
    setBusy(true);
    setFailure(null);
    try {
      await action();
    } catch (error) {
      setFailure(describe(error, 'No se pudo actualizar la notificación.'));
    } finally {
      setBusy(false);
      await refresh();
    }
  }
  return (
    <>
      <div className="notifications-head">
        <h2 id={headingId}>Notificaciones</h2>
        <button
          type="button"
          className="notifications-action"
          disabled={busy || count.data?.count === 0}
          onClick={() => void write(markAllRead)}
        >
          Marcar todas como leídas
        </button>
      </div>
      <div className="notifications-filter">
        {[
          { label: 'Todas', value: false },
          { label: 'No leídas', value: true },
        ].map((option) => (
          <button
            key={option.label}
            type="button"
            aria-pressed={unreadOnly === option.value}
            onClick={() => setUnreadOnly(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
      {failure && (
        <p role="alert" className="notifications-note">
          {failure}
        </p>
      )}
      {feed.isPending ? (
        <Loading />
      ) : feed.isError ? (
        <div className="notifications-note">
          <LoadError error={feed.error} what="las notificaciones" />
          <button
            type="button"
            className="secondary"
            disabled={feed.isFetching}
            onClick={() => void feed.refetch()}
          >
            Reintentar
          </button>
        </div>
      ) : entries.length ? (
        <ul className="notifications-list">
          {entries.map((entry) => (
            <Entry
              key={entry.id}
              entry={entry}
              busy={busy}
              onOpen={() => {
                close();
                // Opening is not held up by the write; the list and count
                // catch up once it lands.
                if (!entry.readAt)
                  void markRead(entry.id, true)
                    .catch(() => undefined)
                    .then(refresh);
              }}
              onToggle={() =>
                void write(() => markRead(entry.id, !entry.readAt))
              }
            />
          ))}
        </ul>
      ) : (
        <p className="notifications-note">
          {unreadOnly
            ? 'No tiene notificaciones sin leer.'
            : 'No tiene notificaciones.'}
        </p>
      )}
      {feed.hasNextPage && (
        <button
          type="button"
          className="secondary notifications-more"
          disabled={feed.isFetching}
          onClick={() => void feed.fetchNextPage()}
        >
          {feed.isFetchingNextPage ? 'Cargando…' : 'Cargar más'}
        </button>
      )}
    </>
  );
}

// The top bar bell: the unread count on a badge and, on press, a panel with
// the user's notifications. Escape or a press elsewhere closes it.
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const headingId = useId();
  const count = useQuery(unreadCountQuery).data?.count ?? 0;
  useEffect(() => {
    if (!open) return;
    panel.current?.focus();
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);
  return (
    <div
      ref={root}
      className="notifications"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        setOpen(false);
        toggle.current?.focus();
      }}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next && !event.currentTarget.contains(next)) setOpen(false);
      }}
    >
      <button
        ref={toggle}
        type="button"
        className="notifications-toggle"
        aria-label={
          count ? 'Notificaciones, ' + count + ' sin leer' : 'Notificaciones'
        }
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <BellIcon />
        {count > 0 && (
          <span className="notification-badge" aria-hidden="true">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>
      {open && (
        <div
          ref={panel}
          id={panelId}
          role="dialog"
          aria-labelledby={headingId}
          tabIndex={-1}
          className="notifications-panel"
        >
          <NotificationList
            headingId={headingId}
            close={() => setOpen(false)}
          />
        </div>
      )}
    </div>
  );
}
