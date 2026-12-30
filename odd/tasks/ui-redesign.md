# Feature: UI redesign — familiar board layout

Locator: `odd/tasks/ui-redesign.md` · Engram mirror: `odd/ui-redesign/tasks`
Design source: Pencil document (outside the repo) exported to `docs/design/ui-redesign/*.png`.

## Objective

Apply the approved Pencil design to the screens that already exist in `apps/web`, so people coming from monday find every element where they expect it: top bar, left sidebar with boards, board header with view tab and toolbar, colored groups with full-color status cells, and the item opening as a side panel.

## Problem and why

The web app works but is plain HTML styled globally, with a top-nav layout that does not match the tool the team is leaving. The user's goal (2026-12-29) is that nobody has to relearn where things are; only the colors differ.

## Scope

In: visual and structural restyle of existing screens — shell, board table, item panel, filters, home, users admin, email settings, login / forgot / reset password.

Out (drawn in the design, but no screen or backend exists; do not build, do not render dead controls):

- "Mi trabajo" nav entry, toolbar "Ordenar / Ocultar / Agrupar / Persona", favorite star, per-group summary row, "Vistos recientemente" cards.
- Notification bell and panel (Phase 1 T11c), share / members dialog, column type picker, create board, help and global search buttons.
- Kanban and calendar views (Phase 2).

## Constraints

- Behavior does not change. Every existing route, mutation, permission check, keyboard path and accessible name keeps working; the existing vitest suite stays green without weakening assertions.
- No new dependencies. Tailwind 4 + the CSS variables in `apps/web/src/styles.css` stay the styling system.
- Code, identifiers and comments in English; UI copy in neutral Spanish ("usted"), reusing the existing strings.
- Every token has a dark value. Since T6, light is the default and dark mode is an explicit user choice (it no longer follows the system setting).
- Use `127.0.0.1`, never `localhost`.

## Design tokens (light)

| Token | Value | Role |
| --- | --- | --- |
| `paper` | `#EEF3EF` | app background behind surfaces |
| `surface` | `#FFFFFF` | content surface |
| `panel` | `#F5F8F5` | sidebar, table header, feeds |
| `ink` | `#172A24` | text |
| `muted` | `#566A61` | secondary text |
| `line` | `#D6DFD9` | hairlines, cell borders |
| `line-strong` | `#A9B9AF` | input and checkbox borders |
| `accent` | `#22604B` | primary action, selection |
| `accent-soft` | `#E2EFE8` | selected nav item, unread, banners |
| `on-accent` | `#FFFFFF` | text on accent and on status fills |
| `danger` / `danger-soft` | `#96272C` / `#F7E4E4` | destructive, overdue, blocked |

Status and group fills come from the label / group color stored in data; text on them is `on-accent`.

Type: Inter (fall back to `system-ui`), 13px base, 24px/700 page titles, 17px/600 group titles. Radius 6px controls, 8px cards, 10px overlays. Top bar 48px, sidebar 264px, table rows 36px, group color bar 6px, item panel 600px.

## Delivery

- Strategy: `single-pr` (user, 2026-12-29). Branch `feat/ui-redesign`, one PR to `main`, opened by Claude, merged by a human.
- Forecast: ~1,500 authored changed lines across 5 work-unit commits.
- Running count: 6,075 (T1 897 + T2 1,616 + T3 1,676 + T4 1,107 + T5 419 + T6 360) — already past the ~1,500 forecast; the dense board CSS was underestimated. Strategy stays `single-pr` by user choice.

## Tasks

- [x] **T1 — Tokens and app shell.** Route: delegated (reading prepares the write; `styles.css` + `router.tsx`). New tokens with dark values; top bar (brand mark, wordmark, user menu with "Mi correo" and "Cerrar sesión"); left sidebar with "Inicio", "Usuarios" (admin only), workspace name and the boards the user can see, active item highlighted. Reference: `home.png`, `board.png`. Checks: `pnpm --filter @gab/web typecheck`, `lint`, `test`.
- [x] **T2 — Board table and filters.** Route: delegated (`boards.tsx`, `cells.tsx`, `editors.tsx`, `reorder.tsx`, `filters.tsx`, `styles.css`). Board header, "Tabla principal" tab, toolbar with "Nueva tarea", search and "Filtrar / n"; group title in group color, table with 6px color bar, bordered 36px cells, full-color status cells, avatar initials for people, "+ Agregar tarea" row; inline filter panel under the toolbar; empty-board state. Reference: `board.png`, `board-filters.png`, `board-empty.png`.
- [x] **T3 — Item panel.** Route: delegated (`item-panel.tsx`, `comments.tsx`, `files.tsx`, `styles.css`). 600px side panel with breadcrumb, title, field list, and "Comentarios / Archivos / Actividad" tabs; composer and comment cards with attachments. Reference: `item-panel.png`.
- [x] **T4 — Home, users and email.** Route: delegated (`account.tsx`, `admin.tsx`, `forms.tsx`, `styles.css`). Home greeting, verify-email banner and "Mis proyectos" table; users directory table with status chips beside the create-user form and the password-link card; email verification, change-email and notice-preference cards. Reference: `home.png`, `users.png`, `email.png`.
- [x] **T5 — Sign-in screens.** Route: delegated (`account.tsx`, `router.tsx`, `styles.css`). Split layout with the brand panel for login, forgot password and reset password. Reference: `login.png`, `forgot-password.png`, `reset-password.png`.

- [x] **T6 — Light by default, dark mode on request, neutral dark palette.** Route: delegated (`styles.css`, `shell.tsx`, `index.html`, new theme module, tests). User request 2026-12-29 after a manual look: the app showed the green-tinted dark palette because it followed the system setting, while the Pencil design is light. Light becomes the default whatever the system says; a control in the account menu switches to dark and back; the choice persists per browser. The dark palette must not be green: neutral grays for surfaces, text and lines, and a neutral light accent (light primary buttons with dark text) instead of green; status and group colors stay as stored. Checks: `pnpm --filter @gab/web typecheck`, `lint`, `test`, `build`.

## Acceptance criteria

- Each screen matches its reference image in structure, placement and tokens at 1440×960, and stays usable at phone width (sidebar collapses, item panel goes full width).
- No control is rendered that does nothing.
- `typecheck`, `lint` and `test` pass for `@gab/web`.

## Progress and evidence

- 2026-12-29: feature document created; branch `feat/ui-redesign` cut from `main` at `8d66844`. Reference images exported to `docs/design/ui-redesign/`.
- 2026-12-29: T1 done — commit `52ed5b7` (8 files, +845/−52). Writer verification: typecheck pass, lint 0 errors (1 pre-existing warning at `boards.tsx:529`), test 157/157, build pass; RED 5 failed → GREEN 8/8 in `test/shell.test.tsx`. Parent spot check: typecheck pass. Review: assessed medium, due (`slice_budget_reached`), declined by the user for this candidate. Not verified visually (no usable Chromium on the machine). Test surfaces added: `test/support.tsx` (baseline `/v1/workspaces` handler) and `test/board.test.tsx` (link assertion scoped to `main`).
- Open product decisions from T1 (kept as built): board swatch color derived from the board id; workspace block repeated per workspace; sign-in screens keep a plain brand header until T5; Inter declared without a served font file.
- 2026-12-29: T2 done — commit `ada72c7` (8 files, +1353/−263). Writer verification: typecheck pass, lint 0 errors (same pre-existing warning), test 164/164, build pass; RED 8 failed → GREEN 73 passed across board, board-filters, editors, reorder. Parent spot check: test 164/164. Review: assessed medium, due (`slice_budget_reached`), declined by the user for this candidate. Not verified visually.
- Open product decisions from T2 (kept as built): status text switches to black or ink when white misses 4.5:1 on the stored label color; group title is the group color mixed toward ink; non-hex colors keep the swatch cell; group counts show loaded items ("50+ tareas") because totals are not in the paginated data; applied filter rows are remove-only; "Nueva tarea" focuses the first group's add field; new Spanish copy for the empty board and filter panel; toolbar uses CSS subgrid without a fallback; `initials` and the palette are duplicated between `cells.tsx` and `shell.tsx`.
- 2026-12-29: T3 done — commit `14322de` (10 files, +1373/−303). Writer verification: typecheck pass, lint 0 errors (same pre-existing warning), test 169/169, build pass; RED 39 of 57 failed → GREEN 169/169. Parent spot check: typecheck pass; test 169/169 in three runs, and 1 unidentified failure (168/169) in a fourth run that did not reproduce — the suite is flaky under the full parallel run on this machine. Review: assessed medium, due (`slice_budget_reached`), declined by the user for this candidate. Not verified visually.
- Open product decisions from T3 (kept as built): the board behind the modal panel looks live but is inert (no scrim, no outside-click close); composer has no attach control because files attach only to an existing comment; "Publicar comentario" kept instead of "Comentar"; the read-only "Grupo" row was replaced by the breadcrumb; a hidden tab with an error shows a red dot and is announced; comment count shows only when the whole feed is loaded; several actions are icon-only with tooltip; "Cambiar nombre" stays visible beside the title; new Spanish copy ("Escriba un comentario…", "· máx. 25 MB", hidden-tab error texts).
- 2026-12-29: T4 done — commit `e7b4db8` (8 files, +969/−138). Writer verification: typecheck pass, lint 0 errors (same pre-existing warning), test 173/173, build pass; RED 4 new tests failed → GREEN 173/173. Parent spot check: test 173/173. Review: assessed medium, due (`slice_budget_reached`), declined by the user for this candidate. Not verified visually.
- Open product decisions from T4 (kept as built): one table per workspace on home with only "Tablero" and "Visibilidad" columns; email page keeps one live flow per route and links to the other; new copy "Empresa" / "Privado", "Verificado" / "Sin verificar", "Mostrando a–b de total"; no amber warning token, so "Sin verificar" is a neutral chip; "Enlace" visible label with the full accessible name; no role select in the create-user form (the mutation sends only name and email); role shown as a muted line under the home greeting.
- 2026-12-29: T5 done — commit `5c7a3ed` (6 files, +404/−15). Writer verification: typecheck pass, lint 0 errors (same pre-existing warning), test 177/177 in three consecutive runs, build pass; RED 3 new route tests failed → GREEN 12/12 in `test/shell.test.tsx`. Parent spot check: test 177/177, build pass. Review: assessed high (`authentication in apps/web/src/auth-layout.tsx`), declined by the user for this candidate; an independent read-only verifier then returned `verified` — no behavior change on the sign-in routes, reset token never rendered, modified test not weakened, all four commands green. Not verified visually.
- Open product decisions from T5 (kept as built): existing control names kept ("Iniciar sesión", "Solicitar enlace", "Volver al inicio de sesión", "Nueva contraseña") instead of the design's; the design's "El enlace vence en 24 horas" was dropped because the emailed link lasts 1 hour; "¿Olvidó su contraseña?" stays below the submit button; no show-password toggle; in dark mode the brand panel takes the light dark-accent value; statement and sketch are hidden on narrow viewports.
- Pre-existing, not caused by this feature (verifier, low): a signed-in user visiting `/login` is not redirected; the reset route accepts only a string token.
- All five tasks are committed. Nothing in this feature has been looked at in a browser: no usable Chromium on the development machine.
- 2026-12-29: user's manual look showed the dark (system) theme; user chose light by default with a dark-mode switch, and a dark palette that is not green. Added T6.
- 2026-12-29: T6 done — commit `8067f4b` (8 files, +322/−38). Light by default; `data-theme="dark"` on the root only by user choice; "Modo oscuro" switch (`role="switch"`) in the account menu; choice stored under `gab-theme` and applied before first paint by an inline script in `index.html`; neutral dark palette (no green; light accent with dark text); `@custom-variant dark` so shadcn `dark:` utilities follow the chosen theme; new `--shade` token replaces hardcoded green-black shadows. Writer verification: typecheck pass, lint 0 errors (same pre-existing warning), test 188/188, build pass; RED theme module missing + 2 switch tests → GREEN. Parent spot check: test 188/188, no `prefers-color-scheme` left in `styles.css`. Review: assessed medium, not due (`under_budget`, 370 lines); stays pending in the slice. No CSP blocks the inline script (Helmet CSP is API-only; Vercel sets no headers). Writer dropped the requested Co-Authored-By trailer because the user's global CLAUDE.md forbids it. Not verified visually.
- Open from T6: dark `--line-strong` on surface is about 2.1:1, under the 3:1 WCAG asks of control borders (light input borders are about 2.05:1 too); in `vite dev` a dark user may see a brief light background (production builds do not).
- 2026-12-29: branch pushed; PR #17 opened against `main` (https://github.com/sistemasgab/gestor_proyectos/pull/17). Awaiting human review and merge.

## Next step

Manual visual pass in light and dark on PR #17; a human approves and merges. Follow-up asked by the user: file storage with Cloudinary vs R2 (pending their answer).
