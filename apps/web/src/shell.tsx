import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { workspaceBoardsQuery, workspacesQuery } from './boards';
import { useCreateBoard, useCreateWorkspace } from './create-board';
import { Form } from './forms';
import {
  ChevronDownIcon,
  HomeIcon,
  MenuIcon,
  MoonIcon,
  PlusIcon,
  UsersIcon,
} from './icons';
import { NotificationBell } from './notifications';
import { saveTheme, shownTheme } from './theme';

// Shown wherever the brand sits: three bars on the accent square.
export function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <b>GAB</b>
      <span className="brand-product">Gestor de proyectos</span>
    </div>
  );
}

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join('');

// Boards carry no color of their own yet, so each one gets a stable swatch
// derived from its id.
const SWATCHES = ['#2f6fb7', '#7b4fa6', '#b4610b', '#1f8a5b', '#c0392f'];
function swatch(id: string) {
  let sum = 0;
  for (const char of id) sum += char.charCodeAt(0);
  return SWATCHES[sum % SWATCHES.length];
}

function WorkspaceBoards({
  id,
  name,
  onNavigate,
}: {
  id: string;
  name: string;
  onNavigate: () => void;
}) {
  const heading = useId();
  const boards = useQuery(workspaceBoardsQuery(id));
  const create = useCreateBoard({ id, name }, onNavigate);
  const createLabel = 'Crear tablero en ' + name;
  return (
    <div className="sidebar-workspace">
      <div className="workspace-row">
        <p className="workspace-name">
          <span className="workspace-mark" aria-hidden="true">
            {initials(name).charAt(0)}
          </span>
          <span className="nav-label">{name}</span>
        </p>
        <button
          type="button"
          className="workspace-add"
          aria-label={createLabel}
          title={createLabel}
          onClick={create.open}
        >
          <PlusIcon />
        </button>
      </div>
      <p className="sidebar-heading" id={heading}>
        Tableros
      </p>
      {boards.isPending ? null : boards.isError ? (
        <p className="sidebar-note">No se pudieron cargar los tableros.</p>
      ) : boards.data.length === 0 ? (
        <p className="sidebar-note">Sin tableros.</p>
      ) : (
        <ul aria-labelledby={heading}>
          {boards.data.map((board) => (
            <li key={board.id}>
              <Link
                className="nav-item"
                to="/boards/$boardId"
                params={{ boardId: board.id }}
                onClick={onNavigate}
              >
                <span
                  className="nav-swatch"
                  style={{ background: swatch(board.id) }}
                  aria-hidden="true"
                />
                <span className="nav-label" title={board.name}>
                  {board.name}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {create.dialog}
    </div>
  );
}

function Sidebar({
  id,
  admin,
  open,
  onNavigate,
}: {
  id: string;
  admin: boolean;
  open: boolean;
  onNavigate: () => void;
}) {
  const workspaces = useQuery(workspacesQuery);
  const create = useCreateWorkspace();
  return (
    <nav
      id={id}
      className={open ? 'sidebar open' : 'sidebar'}
      aria-label="Navegación principal"
    >
      <ul>
        <li>
          <Link
            className="nav-item"
            to="/"
            activeOptions={{ exact: true }}
            onClick={onNavigate}
          >
            <HomeIcon />
            <span className="nav-label">Inicio</span>
          </Link>
        </li>
        {admin && (
          <li>
            <Link className="nav-item" to="/admin/users" onClick={onNavigate}>
              <UsersIcon />
              <span className="nav-label">Usuarios</span>
            </Link>
          </li>
        )}
      </ul>
      {workspaces.isError ? (
        <p className="sidebar-note">No se pudieron cargar los tableros.</p>
      ) : (
        workspaces.data?.map((workspace) => (
          <WorkspaceBoards
            key={workspace.id}
            id={workspace.id}
            name={workspace.name}
            onNavigate={onNavigate}
          />
        ))
      )}
      {admin && (
        <button type="button" className="sidebar-create" onClick={create.open}>
          <PlusIcon />
          Crear espacio de trabajo
        </button>
      )}
      {create.dialog}
    </nav>
  );
}

// Lives in the account menu: the choice applies at once and stays with this
// browser. The menu stays open, so the switch can be flipped back right away.
function DarkModeSwitch() {
  const [dark, setDark] = useState(() => shownTheme() === 'dark');
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      className="menu-switch"
      onClick={() => {
        saveTheme(dark ? 'light' : 'dark');
        setDark(!dark);
      }}
    >
      <MoonIcon />
      <span className="menu-switch-label">Modo oscuro</span>
      <span className="menu-switch-track" aria-hidden="true" />
    </button>
  );
}

function AccountMenu({
  user,
  onSignOut,
}: {
  user: { name: string; email: string };
  onSignOut: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useId();
  // A press anywhere else dismisses the menu, like moving focus out of it.
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);
  return (
    <div
      ref={root}
      className="account"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        setOpen(false);
        toggle.current?.focus();
      }}
      onBlur={(event) => {
        // No related target means a press that did not move focus (a menu
        // button in Safari); the pointer handler above covers real dismissals.
        const next = event.relatedTarget;
        if (next && !event.currentTarget.contains(next)) setOpen(false);
      }}
    >
      <button
        ref={toggle}
        type="button"
        className="account-toggle"
        aria-label="Menú de la cuenta"
        aria-expanded={open}
        aria-controls={open ? panel : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="avatar">{initials(user.name)}</span>
        <ChevronDownIcon />
      </button>
      {open && (
        <div id={panel} className="account-menu">
          <p className="account-identity">
            <b>{user.name}</b>
            <span>{user.email}</span>
          </p>
          <Link
            className="menu-item"
            to="/settings/email"
            onClick={() => setOpen(false)}
          >
            Mi correo
          </Link>
          <DarkModeSwitch />
          <Form keys={[]} submit="Cerrar sesión" onSubmit={onSignOut} />
        </div>
      )}
    </div>
  );
}

// The signed-in frame: top bar, sidebar with the user's boards, and the routed
// screen in the content area.
export function AppShell({
  user,
  onSignOut,
  children,
}: {
  user: { name: string; email: string; role?: string | null };
  onSignOut: () => Promise<void>;
  children: ReactNode;
}) {
  // Only matters below the sidebar breakpoint, where it sits behind the button.
  const [navOpen, setNavOpen] = useState(false);
  const sidebar = useId();
  return (
    <div className="shell">
      <header className="topbar">
        <button
          type="button"
          className="nav-toggle"
          aria-label="Menú de navegación"
          aria-expanded={navOpen}
          aria-controls={sidebar}
          onClick={() => setNavOpen((value) => !value)}
        >
          <MenuIcon />
        </button>
        <Brand />
        <NotificationBell />
        <AccountMenu user={user} onSignOut={onSignOut} />
      </header>
      <div className="shell-body">
        <Sidebar
          id={sidebar}
          admin={user.role === 'admin'}
          open={navOpen}
          onNavigate={() => setNavOpen(false)}
        />
        <main className="shell-main">{children}</main>
      </div>
    </div>
  );
}
