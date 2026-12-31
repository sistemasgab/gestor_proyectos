import {
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { boardSchema, groupSchema, workspaceSchema } from '@gab/shared';
import {
  describe,
  Failure,
  postJson,
  session,
  useIdempotentAction,
} from './api';
import { workspaceBoardsQuery, workspacesQuery } from './boards';
import { Form, UserMessage } from './forms';

type Workspace = { id: string; name: string };
type Visibility = 'private' | 'workspace';
type Run = ReturnType<typeof useIdempotentAction>;

// A centered modal on the native dialog. It renders on the body because its
// opener may sit in the sidebar, which narrow viewports hide.
function Dialog({
  title,
  opener,
  close,
  children,
}: {
  title: string;
  opener: HTMLElement;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    node.querySelector('input')?.focus();
    return () => {
      node.close();
      // The browser restores focus only while the dialog is still in the page.
      opener.focus();
    };
  }, [opener]);
  return createPortal(
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        close();
      }}
    >
      <h2 id={id}>{title}</h2>
      {children}
      <button type="button" className="secondary" onClick={close}>
        Cancelar
      </button>
    </dialog>,
    document.body,
  );
}

// The dialog and the function that opens it, so several buttons can share one
// dialog that outlives them. The idempotency key lives here too: reopening the
// dialog to retry the same payload does not create twice.
function useCreateDialog(
  render: (props: {
    opener: HTMLElement;
    close: () => void;
    run: Run;
  }) => ReactNode,
) {
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const run = useIdempotentAction();
  return {
    open: (event: MouseEvent<HTMLElement>) => setOpener(event.currentTarget),
    dialog: opener && render({ opener, close: () => setOpener(null), run }),
  };
}

export const useCreateBoard = (workspace: Workspace, onCreated?: () => void) =>
  useCreateDialog((props) => (
    <BoardDialog {...props} workspace={workspace} onCreated={onCreated} />
  ));
export const useCreateWorkspace = () =>
  useCreateDialog((props) => <WorkspaceDialog {...props} />);

function BoardDialog({
  workspace,
  opener,
  close,
  run,
  onCreated,
}: {
  workspace: Workspace;
  opener: HTMLElement;
  close: () => void;
  run: Run;
  onCreated?: () => void;
}) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [visibility, setVisibility] = useState<Visibility>('private');
  // Closing while the request is in flight cancels only the navigation.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  function explain(error: unknown) {
    const status = error instanceof Failure ? error.status : undefined;
    // Only global admins see workspaces they do not belong to.
    const admin = client.getQueryData(session.queryKey)?.role === 'admin';
    return describe(
      error,
      status === 409 && admin
        ? 'Para crear tableros aquí debe ser miembro de «' +
            workspace.name +
            '». Pida que agreguen su cuenta a ese espacio de trabajo.'
        : status === 403 || status === 404
          ? 'No tiene permiso para crear tableros en «' + workspace.name + '».'
          : 'No se pudo crear el tablero. Actualice la página y vuelva a intentarlo.',
    );
  }
  return (
    <Dialog title="Crear tablero" opener={opener} close={close}>
      <p>
        Espacio de trabajo: <b>{workspace.name}</b>
      </p>
      <Form
        keys={['boardName', 'description']}
        submit="Crear tablero"
        onSubmit={async ({ boardName, description }) => {
          const body = {
            workspaceId: workspace.id,
            name: boardName,
            ...(description && { description }),
            visibility,
          };
          const board = await run(body, (idempotencyKey) =>
            postJson('/v1/boards', body, boardSchema, { idempotencyKey }),
          ).catch((e: unknown) => {
            throw new UserMessage(explain(e));
          });
          try {
            // Keyed by the board, so a replayed create adds no second group.
            await postJson(
              '/v1/boards/' + encodeURIComponent(board.id) + '/groups',
              { name: 'Grupo nuevo' },
              groupSchema,
              { idempotencyKey: board.id },
            );
          } catch (e) {
            // The board exists and its page offers adding a group; only an
            // ended session stops here.
            if (e instanceof Failure && e.status === 401) throw e;
          }
          void client.invalidateQueries({
            queryKey: workspaceBoardsQuery(workspace.id).queryKey,
          });
          if (!mounted.current) return;
          close();
          onCreated?.();
          await navigate({
            to: '/boards/$boardId',
            params: { boardId: board.id },
          });
        }}
      >
        <fieldset className="choices">
          <legend>Visibilidad</legend>
          <VisibilityChoice
            value="private"
            label="Privado"
            help="Solo lo ven las personas que se agreguen al tablero y los administradores del sistema."
            selected={visibility}
            onSelect={setVisibility}
          />
          <VisibilityChoice
            value="workspace"
            label="Empresa"
            help={
              'Lo ven todas las personas de «' +
              workspace.name +
              '». Para editarlo, hay que agregarlas al tablero.'
            }
            selected={visibility}
            onSelect={setVisibility}
          />
        </fieldset>
      </Form>
    </Dialog>
  );
}

function VisibilityChoice({
  value,
  label,
  help,
  selected,
  onSelect,
}: {
  value: Visibility;
  label: string;
  help: string;
  selected: Visibility;
  onSelect: (value: Visibility) => void;
}) {
  const name = useId();
  return (
    <label className="choice">
      <input
        type="radio"
        name="visibility"
        value={value}
        checked={selected === value}
        aria-labelledby={name}
        aria-describedby={name + '-help'}
        onChange={() => onSelect(value)}
      />
      <span>
        <b id={name}>{label}</b>
        <small id={name + '-help'}>{help}</small>
      </span>
    </label>
  );
}

function WorkspaceDialog({
  opener,
  close,
  run,
}: {
  opener: HTMLElement;
  close: () => void;
  run: Run;
}) {
  const client = useQueryClient();
  return (
    <Dialog title="Crear espacio de trabajo" opener={opener} close={close}>
      <p>Agrupa los tableros de un equipo o de una empresa.</p>
      <Form
        keys={['workspaceName']}
        submit="Crear espacio de trabajo"
        onSubmit={async ({ workspaceName }) => {
          const body = { name: workspaceName };
          await run(body, (idempotencyKey) =>
            postJson('/v1/workspaces', body, workspaceSchema, {
              idempotencyKey,
            }),
          ).catch((e: unknown) => {
            throw new UserMessage(
              describe(
                e,
                e instanceof Failure && e.status === 403
                  ? 'Solo un administrador puede crear espacios de trabajo.'
                  : 'No se pudo crear el espacio de trabajo.',
              ),
            );
          });
          void client.invalidateQueries({ queryKey: workspacesQuery.queryKey });
          close();
        }}
      />
    </Dialog>
  );
}
