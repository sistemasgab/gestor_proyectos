import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import type { ResetLinkResponse } from '@gab/shared';
import { auth, describe, issueLink, session, unwrap } from './api';
import { Form, Notice, useFreshAction } from './forms';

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
    <dialog ref={ref} aria-labelledby={id} onCancel={close}>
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
    <>
      <h1>Usuarios</h1>
      <section>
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
      <section>
        <h2>Directorio</h2>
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
        ) : !list.data?.users.length ? (
          <p>No hay usuarios en esta página.</p>
        ) : (
          <ul className="directory">
            {list.data.users.map((u) => (
              <li key={u.id}>
                <h3>{u.name}</h3>
                <p>{u.email}</p>
                <p>
                  {u.role === 'admin' ? 'Administrador' : 'Miembro'} ·{' '}
                  {u.emailVerified
                    ? 'Correo verificado'
                    : 'Correo sin verificar'}{' '}
                  · {u.banned ? 'Cuenta bloqueada' : 'Cuenta activa'}
                </p>
                <div className="actions">
                  <button
                    disabled={!!u.banned || busy || !!fresh.prompt}
                    onClick={() => void generate(u.id)}
                  >
                    Generar enlace para definir contraseña
                  </button>
                  <button
                    className="secondary"
                    onClick={() =>
                      setConfirm({ id: u.id, name: u.name, banned: !!u.banned })
                    }
                  >
                    {u.banned ? 'Desbloquear' : 'Bloquear'}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {offset > 0 && (
          <button onClick={() => setOffset(offset - PAGE_SIZE)}>
            Anterior
          </button>
        )}
        {offset + PAGE_SIZE < (list.data?.total ?? 0) && (
          <button onClick={() => setOffset(offset + PAGE_SIZE)}>
            Siguiente
          </button>
        )}
      </section>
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
          <label>
            Enlace de un solo uso
            <input
              readOnly
              value={link.url}
              onFocus={(e) => e.target.select()}
            />
          </label>
          <p>Vence: {new Date(link.expiresAt).toLocaleString('es-MX')}</p>
          <Form
            keys={[]}
            submit="Copiar enlace"
            onSubmit={async () => {
              await navigator.clipboard.writeText(link.url);
              setCopied(true);
            }}
          />
          {copied && <p role="status">Enlace copiado.</p>}
        </Dialog>
      )}
    </>
  );
}
