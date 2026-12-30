import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import type { ResetLinkResponse } from '@gab/shared';
import { auth, describe, issueLink, session, unwrap } from './api';
import { VerifiedState } from './account';
import { Avatar } from './cells';
import { Form, Notice, useFreshAction } from './forms';
import { CopyIcon, KeyIcon } from './icons';

const PAGE_SIZE = 25;

function Dialog({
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
    <dialog ref={ref} className="modal" aria-labelledby={id} onCancel={close}>
      <h2 id={id}>{title}</h2>
      {children}
      <button className="secondary" onClick={close}>
        Cerrar
      </button>
    </dialog>
  );
}
export function Users() {
  const { data: me } = useSuspenseQuery(session);
  const fresh = useFreshAction(me.email);
  const [offset, setOffset] = useState(0);
  const list = useQuery({
    queryKey: ['users', offset],
    queryFn: () =>
      unwrap(
        auth.admin.listUsers({
          query: {
            limit: PAGE_SIZE,
            offset,
            sortBy: 'email',
            sortDirection: 'asc',
          },
        }),
      ),
  });
  const [link, setLink] = useState<ResetLinkResponse | null>(null);
  const [confirm, setConfirm] = useState<{
    id: string;
    name: string;
    banned: boolean;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const directoryId = useId();
  const linkId = useId();
  const users = list.data?.users ?? [];
  const total = list.data?.total ?? 0;
  async function generate(id: string) {
    setBusy(true);
    setError('');
    try {
      await fresh.run(async () => {
        setLink(await issueLink(id));
        setCopied(false);
      });
    } catch (e) {
      setError(
        describe(
          e,
          'No se pudo generar el enlace. Compruebe el estado de la cuenta.',
        ),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="page users">
      <header className="page-head">
        <h1>Usuarios</h1>
      </header>
      <div className="users-layout">
        <section className="users-directory">
          <h2 id={directoryId} className="sr-only">
            Directorio
          </h2>
          {fresh.prompt}
          {error && <Notice>{error}</Notice>}
          {list.isPending ? (
            <p role="status">Cargando usuarios…</p>
          ) : list.isError ? (
            <>
              <Notice>No se pudo cargar el directorio.</Notice>
              <button onClick={() => void list.refetch()}>
                Volver a intentar
              </button>
            </>
          ) : !users.length ? (
            <p className="empty-note">No hay usuarios en esta página.</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table" aria-labelledby={directoryId}>
                <thead>
                  <tr>
                    <th scope="col">Persona</th>
                    <th scope="col">Rol</th>
                    <th scope="col">Correo</th>
                    <th scope="col">Estado</th>
                    <th scope="col">
                      <span className="sr-only">Acciones</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <div className="person-cell">
                          <Avatar id={u.id} name={u.name} />
                          <div>
                            <b>{u.name}</b>
                            <span>{u.email}</span>
                          </div>
                        </div>
                      </td>
                      <td>
                        {u.role === 'admin' ? 'Administrador' : 'Miembro'}
                      </td>
                      <td>
                        <VerifiedState verified={u.emailVerified} />
                      </td>
                      <td>
                        <span className={u.banned ? 'chip-blocked' : 'chip-ok'}>
                          {u.banned ? 'Bloqueado' : 'Activo'}
                        </span>
                      </td>
                      <td>
                        <div className="row-actions">
                          {/* The short visible label is part of the full name. */}
                          <button
                            className="quiet"
                            aria-label="Generar enlace para definir contraseña"
                            title="Generar enlace para definir contraseña"
                            disabled={!!u.banned || busy || !!fresh.prompt}
                            onClick={() => void generate(u.id)}
                          >
                            <KeyIcon />
                            Enlace
                          </button>
                          <button
                            className={
                              u.banned ? 'quiet neutral' : 'quiet danger'
                            }
                            onClick={() =>
                              setConfirm({
                                id: u.id,
                                name: u.name,
                                banned: !!u.banned,
                              })
                            }
                          >
                            {u.banned ? 'Desbloquear' : 'Bloquear'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="pager">
            {users.length > 0 && (
              <p>
                Mostrando {offset + 1}–{offset + users.length} de {total}
              </p>
            )}
            {offset > 0 && (
              <button
                className="secondary"
                onClick={() => setOffset(offset - PAGE_SIZE)}
              >
                Anterior
              </button>
            )}
            {offset + PAGE_SIZE < total && (
              <button
                className="secondary"
                onClick={() => setOffset(offset + PAGE_SIZE)}
              >
                Siguiente
              </button>
            )}
          </div>
        </section>
        <section className="card">
          <h2>Crear usuario</h2>
          <Form
            keys={['name', 'email']}
            submit="Crear usuario"
            onSubmit={async (v) => {
              await unwrap(auth.admin.createUser(v));
              await list.refetch();
              setMessage(
                'Usuario creado. Genere un enlace para que defina su contraseña.',
              );
            }}
          />
          {message && <p role="status">{message}</p>}
        </section>
      </div>
      {confirm && (
        <Dialog
          title={confirm.banned ? 'Desbloquear cuenta' : 'Bloquear cuenta'}
          close={() => setConfirm(null)}
        >
          <p>
            {confirm.banned
              ? 'Se permitirá el acceso de '
              : 'Se cerrarán todas las sesiones de '}
            {confirm.name}.
          </p>
          <Form
            keys={[]}
            submit="Confirmar"
            onSubmit={async () => {
              const args = { userId: confirm.id };
              if (confirm.banned) await unwrap(auth.admin.unbanUser(args));
              else await unwrap(auth.admin.banUser(args));
              setConfirm(null);
              await list.refetch();
            }}
          />
        </Dialog>
      )}
      {link && (
        <Dialog
          title="Enlace para definir contraseña"
          close={() => setLink(null)}
        >
          <p>
            Comparta este enlace solo por un canal de confianza. No se volverá a
            mostrar al cerrar esta ventana.
          </p>
          <div className="link-field">
            <label htmlFor={linkId}>Enlace de un solo uso</label>
            <div className="link-row">
              <input
                id={linkId}
                readOnly
                value={link.url}
                onFocus={(e) => e.target.select()}
              />
              <Form
                keys={[]}
                submit="Copiar enlace"
                icon={<CopyIcon />}
                onSubmit={async () => {
                  await navigator.clipboard.writeText(link.url);
                  setCopied(true);
                }}
              />
            </div>
            <p>Vence: {new Date(link.expiresAt).toLocaleString('es-MX')}</p>
          </div>
          {copied && <p role="status">Enlace copiado.</p>}
        </Dialog>
      )}
    </div>
  );
}
