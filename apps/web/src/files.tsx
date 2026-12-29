import { useId, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import {
  ALLOWED_FILE_MIME_TYPES,
  fileDownloadSchema,
  fileMimeTypeSchema,
  fileNameSchema,
  fileSchema,
  fileUploadSchema,
  MAX_FILE_SIZE_BYTES,
  MAX_FILES_PER_PARENT,
} from '@gab/shared';
import {
  deleteJson,
  describe,
  Failure,
  getAllPages,
  getUncached,
  postJson,
  putSigned,
  session,
} from './api';
import { DownloadIcon, FileIcon, PaperclipIcon, TrashIcon } from './icons';
import { commentFilesKey, itemFilesKey, itemKey, itemPath } from './keys';

type FileRow = z.output<typeof fileSchema>;
// A files list belongs to an item (optionally one of its files columns) or to
// a comment on that item.
type Parent = { itemId: string; columnId?: string; commentId?: string };

// Navigation goes through here so tests can observe it without leaving jsdom.
export const browser = {
  open: (url: string) => window.location.assign(url),
};

const MAX_MB = MAX_FILE_SIZE_BYTES / 1024 / 1024;
const STORAGE_DOWN =
  'El almacenamiento de archivos no está disponible. Inténtelo más tarde.';
const fileUrl = (id: string) => '/v1/files/' + encodeURIComponent(id);

function source({ itemId, commentId }: Parent) {
  return commentId
    ? {
        key: commentFilesKey(commentId),
        path: '/v1/comments/' + encodeURIComponent(commentId) + '/files',
      }
    : { key: itemFilesKey(itemId), path: itemPath(itemId) + '/files' };
}
// Item files are one page: the API caps them at MAX_FILES_PER_PARENT per item,
// so the item list, its files columns and the table cells share one request.
function useFiles(parent: Parent) {
  const { key, path } = source(parent);
  return useQuery({
    queryKey: key,
    queryFn: () => getAllPages(path, fileSchema),
  });
}

// The same checks the API applies, so a rejected file never reaches it.
export function checkFile(file: File) {
  if (file.size === 0) return 'El archivo está vacío.';
  if (file.size > MAX_FILE_SIZE_BYTES)
    return 'El archivo supera el límite de ' + MAX_MB + ' MB.';
  if (!fileMimeTypeSchema.safeParse(file.type).success)
    return 'Este tipo de archivo no está permitido. Use PDF, documentos de Office u OpenDocument, CSV, texto o imágenes PNG, JPEG, WebP o GIF.';
  if (!fileNameSchema.safeParse(file.name).success)
    return 'El nombre del archivo no es válido.';
  return null;
}

type Stage = 'create' | 'put' | 'confirm';
function uploadError(error: unknown, stage: Stage) {
  if (error instanceof Failure && error.status === 503) return STORAGE_DOWN;
  if (stage === 'put')
    return 'No se pudo subir el archivo. Inténtelo de nuevo.';
  if (stage === 'confirm')
    return describe(
      error,
      'No se pudo completar la subida del archivo. Inténtelo de nuevo.',
    );
  if (error instanceof Failure && error.status === 409)
    return (
      'No se pudo agregar el archivo: se alcanzó el límite de ' +
      MAX_FILES_PER_PARENT +
      ' archivos o el contenido está archivado.'
    );
  return describe(
    error,
    'No se pudo agregar el archivo. Revise sus permisos y vuelva a intentarlo.',
  );
}

const sizeFormat = new Intl.NumberFormat('es', { maximumFractionDigits: 1 });
function formatSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return sizeFormat.format(bytes / 1024) + ' KB';
  return sizeFormat.format(bytes / 1024 / 1024) + ' MB';
}

// Read-only table summary of a files column.
export function FileCount({
  itemId,
  columnId,
  empty,
}: {
  itemId: string;
  columnId: string;
  empty: string;
}) {
  const files = useFiles({ itemId });
  const count =
    files.data?.filter((file) => file.columnId === columnId).length ?? 0;
  return count ? count + (count === 1 ? ' archivo' : ' archivos') : empty;
}

export function Files({
  parent,
  uploadLabel,
  emptyText,
  uploadable,
  writable,
  moderator,
}: {
  parent: Parent;
  uploadLabel: string;
  emptyText?: string;
  // May add files here (comments: only their author).
  uploadable: boolean;
  // May remove files here: uploaders their own, moderators any.
  writable: boolean;
  moderator: boolean;
}) {
  const client = useQueryClient();
  const viewer = useQuery(session);
  const files = useFiles(parent);
  const all = files.data ?? [];
  const shown = parent.commentId
    ? all
    : all.filter((file) => file.columnId === (parent.columnId ?? null));
  async function refresh() {
    await Promise.all([
      client.invalidateQueries({ queryKey: source(parent).key }),
      client.invalidateQueries({
        queryKey: [...itemKey(parent.itemId), 'activity'],
      }),
    ]);
  }
  return (
    <div className="files">
      {files.isPending ? (
        <p role="status">Cargando archivos…</p>
      ) : files.isError ? (
        <p role="alert">
          No se pudieron cargar los archivos.{' '}
          <button
            type="button"
            className="secondary"
            disabled={files.isFetching}
            onClick={() => void files.refetch()}
          >
            Reintentar archivos
          </button>
        </p>
      ) : shown.length ? (
        <ul className="file-list">
          {shown.map((file) => (
            <FileEntry
              key={file.id}
              file={file}
              removable={
                writable && (moderator || file.uploaderId === viewer.data?.id)
              }
              refresh={refresh}
            />
          ))}
        </ul>
      ) : (
        emptyText && <p className="empty">{emptyText}</p>
      )}
      {uploadable && (
        <Upload
          parent={parent}
          label={uploadLabel}
          // Pending uploads also count on the API, which has the last word.
          full={all.length >= MAX_FILES_PER_PARENT}
          refresh={refresh}
        />
      )}
    </div>
  );
}

function Upload({
  parent,
  label,
  full,
  refresh,
}: {
  parent: Parent;
  label: string;
  full: boolean;
  refresh: () => Promise<void>;
}) {
  const id = useId();
  const hintId = useId();
  const [uploading, setUploading] = useState<string | null>(null);
  const [error, setError] = useState('');
  const lock = useRef(false);
  async function upload(file: File) {
    if (lock.current) return;
    const problem = checkFile(file);
    if (problem) {
      setError(problem);
      return;
    }
    lock.current = true;
    setUploading(file.name);
    setError('');
    let stage: Stage = 'create';
    let pendingId: string | null = null;
    try {
      // No Idempotency-Key: a replay would return an expired signed URL (T7b).
      const created = await postJson(
        source(parent).path,
        {
          name: fileNameSchema.parse(file.name),
          mimeType: file.type,
          size: file.size,
          ...(parent.columnId ? { columnId: parent.columnId } : {}),
        },
        fileUploadSchema,
      );
      pendingId = created.file.id;
      stage = 'put';
      await putSigned(created.upload, file);
      stage = 'confirm';
      await postJson(fileUrl(pendingId) + '/confirm', {}, fileSchema);
      pendingId = null;
      await refresh();
    } catch (e) {
      setError(uploadError(e, stage));
      // A refused upload or confirmation leaves a pending row that counts
      // toward the limit: discard it. An unanswered confirm is left alone,
      // since it may have succeeded.
      if (pendingId && (stage === 'put' || e instanceof Failure))
        await deleteJson(fileUrl(pendingId)).catch(() => undefined);
    } finally {
      lock.current = false;
      setUploading(null);
    }
  }
  return (
    <div className="file-upload">
      {/* The input comes first so its focus and disabled states can style
          the label, which is the control people see. */}
      <input
        id={id}
        className="file-input"
        type="file"
        aria-describedby={hintId}
        accept={ALLOWED_FILE_MIME_TYPES.join(',')}
        disabled={uploading !== null || full}
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Choosing the same file again after a failure fires a new change.
          e.target.value = '';
          if (file) void upload(file);
        }}
      />
      <label htmlFor={id} className="file-pick">
        <PaperclipIcon />
        {label}
      </label>
      <span id={hintId} className="file-hint">
        máx. {MAX_MB} MB
      </span>
      {uploading !== null && <p role="status">Subiendo «{uploading}»…</p>}
      {full && <p>Se alcanzó el límite de {MAX_FILES_PER_PARENT} archivos.</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

function FileEntry({
  file,
  removable,
  refresh,
}: {
  file: FileRow;
  removable: boolean;
  refresh: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  async function run(action: () => Promise<void>, fallback: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(
        e instanceof Failure && e.status === 503
          ? STORAGE_DOWN
          : e instanceof Failure && e.status === 409
            ? 'No se pudo eliminar: el contenido está archivado.'
            : describe(e, fallback),
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  // Signed download URLs expire within minutes: request one per click.
  const download = () =>
    run(async () => {
      const { url } = await getUncached(
        fileUrl(file.id) + '/download',
        fileDownloadSchema,
      );
      browser.open(url);
    }, 'No se pudo descargar el archivo. Actualice la tarea y vuelva a intentarlo.');
  const remove = () =>
    run(async () => {
      await deleteJson(fileUrl(file.id));
      await refresh();
    }, 'No se pudo eliminar el archivo. Revise sus permisos y vuelva a intentarlo.');
  return (
    <li className="file">
      <FileIcon />
      <span className="file-name">{file.name}</span>{' '}
      <span className="file-size">{formatSize(file.size)}</span>
      <button
        type="button"
        className="icon-button"
        disabled={busy}
        aria-label={'Descargar ' + file.name}
        title="Descargar"
        onClick={() => void download()}
      >
        <DownloadIcon />
      </button>
      {removable && !confirming && (
        <button
          type="button"
          className="icon-button danger"
          disabled={busy}
          aria-label={'Eliminar ' + file.name}
          title="Eliminar"
          onClick={() => {
            setError('');
            setConfirming(true);
          }}
        >
          <TrashIcon />
        </button>
      )}
      {removable && confirming && (
        <div
          className="confirm"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              if (!busy) setConfirming(false);
            }
          }}
        >
          <p>
            ¿Desea eliminar «{file.name}»? Esta acción no se puede deshacer.
          </p>
          <div className="actions">
            <button
              type="button"
              className="destructive"
              disabled={busy}
              onClick={() => void remove()}
            >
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
