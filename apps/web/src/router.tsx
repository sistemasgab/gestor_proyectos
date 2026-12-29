import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Link,
  Outlet,
  redirect,
  useMatches,
  useRouter,
  type RouterHistory,
} from '@tanstack/react-router';
import { QueryClient, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { auth, Failure, session, unwrap } from './api';
import { Login, Forgot, Reset, Home, EmailFlow, safeRedirect } from './account';
import { Users } from './admin';
import { Board } from './boards';
import { validateBoardSearch } from './filters';
import { ItemPanel } from './item-panel';
import { reportError } from './telemetry';
import { AppShell, Brand } from './shell';
import { AuthLayout } from './auth-layout';

function Layout() {
  const router = useRouter();
  const client = useQueryClient();
  useEffect(() => {
    const expire = () => {
      client.clear();
      void router.navigate({ to: '/login', replace: true });
    };
    window.addEventListener('session-ended', expire);
    return () => window.removeEventListener('session-ended', expire);
  }, [router, client]);
  // The signed-in frame comes from AppShell and the sign-in screens bring the
  // brand panel; everything else (the first load, a failed load, not found)
  // keeps the plain frame.
  const frame = useMatches({
    select: (matches) => {
      const shown = (id: string) =>
        matches.some((m) => m.routeId === id && m.status === 'success');
      if (shown(secured.id)) return 'app';
      return [login.id, forgot.id, reset.id].some(shown) ? 'auth' : 'plain';
    },
  });
  if (frame === 'app') return <Outlet />;
  if (frame === 'auth')
    return (
      <AuthLayout>
        <Outlet />
      </AuthLayout>
    );
  return (
    <>
      <header className="topbar">
        <Brand />
      </header>
      <main>
        <Outlet />
      </main>
    </>
  );
}
function Shell() {
  const { user } = secured.useRouteContext();
  const client = useQueryClient();
  const router = useRouter();
  return (
    <AppShell
      user={user}
      onSignOut={async () => {
        await unwrap(auth.signOut());
        client.clear();
        await router.navigate({ to: '/login', replace: true });
      }}
    >
      <Outlet />
    </AppShell>
  );
}
const root = createRootRouteWithContext<{ client: QueryClient }>()({
  component: Layout,
  notFoundComponent: () => (
    <>
      <h1>Página no encontrada</h1>
      <Link to="/">Volver al inicio</Link>
    </>
  ),
});
const secured = createRoute({
  getParentRoute: () => root,
  id: 'secured',
  component: Shell,
  beforeLoad: async ({ context, location }) => {
    try {
      return { user: await context.client.fetchQuery(session) };
    } catch (e) {
      // Keeps the requested page, so signing in returns to it.
      if (e instanceof Failure && e.status === 401)
        throw redirect({
          to: '/login',
          search: location.href === '/' ? {} : { redirect: location.href },
          replace: true,
        });
      throw e;
    }
  },
});
const login = createRoute({
  getParentRoute: () => root,
  path: 'login',
  component: Login,
  validateSearch: (
    v: Record<string, unknown>,
  ): { reset?: boolean; redirect?: string } => {
    const target = safeRedirect(v.redirect);
    return {
      ...(v.reset === true && { reset: true }),
      ...(target && { redirect: target }),
    };
  },
});
const forgot = createRoute({
  getParentRoute: () => root,
  path: 'forgot-password',
  component: Forgot,
});
const reset = createRoute({
  getParentRoute: () => root,
  path: 'reset-password',
  component: Reset,
  validateSearch: (v: Record<string, unknown>): { token?: string } =>
    typeof v.token === 'string' ? { token: v.token } : {},
});
const board = createRoute({
  getParentRoute: () => secured,
  path: 'boards/$boardId',
  // Search and filters live in the URL; the item route inherits them.
  validateSearch: validateBoardSearch,
  component: function BoardPage() {
    const { boardId } = board.useParams();
    const search = board.useSearch();
    return <Board key={boardId} boardId={boardId} search={search} />;
  },
});
// The board is a layout: its index shows only the board, and an item route
// renders the detail panel over it (Board renders the Outlet).
const boardIndex = createRoute({
  getParentRoute: () => board,
  path: '/',
});
const item = createRoute({
  getParentRoute: () => board,
  path: 'items/$itemId',
  component: function ItemPage() {
    const { boardId, itemId } = item.useParams();
    const search = item.useSearch();
    return (
      <ItemPanel
        key={itemId}
        boardId={boardId}
        itemId={itemId}
        search={search}
      />
    );
  },
});
const tree = root.addChildren([
  login,
  reset,
  forgot,
  secured.addChildren([
    createRoute({ getParentRoute: () => secured, path: '/', component: Home }),
    board.addChildren([boardIndex, item]),
    createRoute({
      getParentRoute: () => secured,
      path: 'verify-email',
      component: EmailFlow,
    }),
    createRoute({
      getParentRoute: () => secured,
      path: 'settings/email',
      component: () => <EmailFlow change />,
    }),
    createRoute({
      getParentRoute: () => secured,
      path: 'admin/users',
      component: Users,
      beforeLoad: ({ context }) => {
        if (context.user.role !== 'admin')
          throw redirect({ to: '/', replace: true });
      },
    }),
  ]),
]);
export function createApp(history?: RouterHistory) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const router = createRouter({
    routeTree: tree,
    context: { client },
    history,
    defaultPendingComponent: () => <p role="status">Cargando…</p>,
    defaultOnCatch: reportError,
    defaultErrorComponent: () => (
      <>
        <h1>No se pudo cargar la página</h1>
        <a href="/">Volver a intentar</a>
      </>
    ),
  });
  return { client, router };
}
declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createApp>['router'];
  }
}
