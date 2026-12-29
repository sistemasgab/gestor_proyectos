import { useEffect, useId, useRef, useState } from 'react';
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  commentBodySchema,
  commentPageSchema,
  commentSchema,
} from '@gab/shared';
import type { z } from 'zod';
import {
  deleteJson,
  describe,
  Failure,
  getJson,
  patchJson,
  postJson,
  session,
  useIdempotentAction,
} from './api';
import { LoadError, Loading } from './boards';
import { UNKNOWN_PERSON } from './cells';
import { Files } from './files';
import { itemKey, itemPath } from './keys';

type Comment = z.output<typeof commentSchema>;
const dateFormat = new Intl.DateTimeFormat('es', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function Comments({
  itemId,
  people,
  writable,
  filesWritable,
  moderator,
}: {
  itemId: string;
  people: ReadonlyMap<string, string>;
  writable: boolean;
  // file.write on a writable item: authors attach, uploaders and moderators remove.
  filesWritable: boolean;
  moderator: boolean;
}) {
  const heading = useId();
  const client = useQueryClient();
  const viewer = useQuery(session);
  const key = [...itemKey(itemId), 'comments'];
  const feed = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam }) =>
      getJson(itemPath(itemId) + '/comments', commentPageSchema, {
        cursor: pageParam,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  async function refresh() {
    await Promise.all([
      client.invalidateQueries({ queryKey: key }),
      client.invalidateQueries({ queryKey: [...itemKey(itemId), 'activity'] }),
    ]);
  }
  const entries = feed.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <section aria-labelledby={heading} className="comments">
      <h3 id={heading}>Comentarios</h3>
      {feed.isPending ? (
        <Loading />
      ) : entries.length ? (
        <ol>
          {entries.map((comment) => (
            <CommentRow
              key={comment.id}
              comment={comment}
              author={
                people.get(comment.authorId) ??
                (viewer.data?.id === comment.authorId
                  ? viewer.data.name
                  : UNKNOWN_PERSON)
              }
              editable={writable && viewer.data?.id === comment.authorId}
              removable={
                moderator || (writable && viewer.data?.id === comment.authorId)
              }
              filesWritable={filesWritable}
              attachable={filesWritable && viewer.data?.id === comment.authorId}
              moderator={moderator}
              refresh={refresh}
            />
          ))}
        </ol>
      ) : (
        !feed.isError && <p>Aún no hay comentarios.</p>
      )}
      {feed.isError && (
        <>
          <LoadError error={feed.error} what="los comentarios" />
          <button
            type="button"
            className="secondary"
            disabled={feed.isFetching}
            onClick={() => void feed.refetch()}
          >
            Reintentar comentarios
          </button>
        </>
      )}
      {feed.hasNextPage && (
        <button
          type="button"
          className="secondary"
          disabled={feed.isFetching}
          onClick={() => void feed.fetchNextPage()}
        >
          {feed.isFetchingNextPage ? 'Cargando…' : 'Cargar más comentarios'}
        </button>
      )}
      {writable && (
        <CommentForm
          key={itemId}
          label="Nuevo comentario"
          submit="Publicar comentario"
          pending="Publicando…"
          save={async (body, key) => {
            await postJson(
              itemPath(itemId) + '/comments',
              { body },
              commentSchema,
              { idempotencyKey: key },
            );
            await refresh();
          }}
        />
      )}
    </section>
  );
}

function CommentForm({
  label,
  submit,
  pending,
  initial = '',
  save,
  cancel,
}: {
  label: string;
  submit: string;
  pending: string;
  initial?: string;
  save: (body: string, key: string) => Promise<void>;
  cancel?: () => void;
}) {
  const id = useId();
  const errorId = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const isEdit = !!cancel;
  useEffect(() => {
    if (isEdit) input.current?.focus();
  }, [isEdit]);
  const [body, setBody] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const run = useIdempotentAction();
  async function send() {
    if (lock.current) return;
    const parsed = commentBodySchema.safeParse({ body });
    if (!parsed.success) {
      setError(
        'Escriba un comentario de entre 1 y 10 000 caracteres, sin caracteres nulos.',
      );
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await run(parsed.data, (key) => save(parsed.data.body, key));
      setBody('');
    } catch (e) {
      setError(
        describe(
          e,
          'No se pudo guardar el comentario. Revise sus permisos y vuelva a intentarlo.',
        ),
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <form
      className="comment-form"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      onKeyDown={(e) => {
        // Editing Escape returns to the comment, not out of the item sheet.
        if (e.key === 'Escape' && cancel) {
          e.preventDefault();
          if (!busy) cancel();
        }
      }}
    >
      <label htmlFor={id}>{label}</label>
      <textarea
        ref={input}
        id={id}
        value={body}
        rows={3}
        maxLength={10000}
        disabled={busy}
        aria-invalid={!!error}
        aria-describedby={error ? errorId : undefined}
        onChange={(e) => setBody(e.target.value)}
      />
      <div className="actions">
        <button type="submit" disabled={busy}>
          {busy ? pending : submit}
        </button>
        {cancel && (
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={cancel}
          >
            Cancelar edición
          </button>
        )}
      </div>
      {error && (
        <p id={errorId} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

function CommentRow({
  comment,
  author,
  editable,
  removable,
  filesWritable,
  attachable,
  moderator,
  refresh,
}: {
  comment: Comment;
  author: string;
  editable: boolean;
  removable: boolean;
  filesWritable: boolean;
  attachable: boolean;
  moderator: boolean;
  refresh: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  useEffect(() => {
    if (!editing && wasEditing.current) editButton.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  async function remove() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await deleteJson('/v1/comments/' + encodeURIComponent(comment.id));
      await refresh();
    } catch (e) {
      // A session expiry clears the query cache; never repopulate it here.
      setError(
        e instanceof Failure && e.status === 409
          ? 'No se pudo eliminar: un comentario archivado puede conservar archivos adjuntos. Actualice la tarea y revise sus permisos.'
          : describe(
              e,
              'No se pudo eliminar el comentario. Revise sus permisos y vuelva a intentarlo.',
            ),
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <li>
      <p className="comment-meta">
        <strong>{author}</strong> ·{' '}
        <time dateTime={comment.createdAt}>
          {dateFormat.format(new Date(comment.createdAt))}
        </time>
        {comment.updatedAt !== comment.createdAt && ' · Editado'}
      </p>
      {editing && editable ? (
        <CommentForm
          label="Editar comentario"
          submit="Guardar comentario"
          pending="Guardando…"
          initial={comment.body}
          cancel={() => setEditing(false)}
          save={async (body) => {
            await patchJson(
              '/v1/comments/' + encodeURIComponent(comment.id),
              { body },
              commentSchema,
            );
            setEditing(false);
            await refresh();
          }}
        />
      ) : (
        <p className="comment-body">{comment.body}</p>
      )}
      <Files
        parent={{ itemId: comment.itemId, commentId: comment.id }}
        uploadLabel="Adjuntar archivo al comentario"
        uploadable={attachable && !editing}
        writable={filesWritable}
        moderator={moderator}
      />
      {!editing && (
        <div className="actions">
          {editable && !confirming && (
            <button
              type="button"
              className="secondary"
              ref={editButton}
              onClick={() => setEditing(true)}
            >
              Editar comentario
            </button>
          )}
          {removable && !confirming && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setError('');
                setConfirming(true);
              }}
            >
              Eliminar comentario
            </button>
          )}
        </div>
      )}
      {confirming && removable && (
        <div
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              if (!busy) setConfirming(false);
            }
          }}
        >
          <p>
            ¿Desea eliminar este comentario? Se eliminarán también sus archivos
            adjuntos. Esta acción no se puede deshacer.
          </p>
          <div className="actions">
            <button type="button" disabled={busy} onClick={() => void remove()}>
              {busy ? 'Eliminando…' : 'Confirmar eliminación'}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              Cancelar eliminación
            </button>
          </div>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </li>
  );
}
