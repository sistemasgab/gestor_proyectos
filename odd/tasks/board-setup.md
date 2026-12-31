# Board setup from the web

Mirror: Engram topic `odd/board-setup/tasks`. This file is the source of truth.

## Objective

A user can set up a working board from zero in the web app, with no script and no help.

## Problem and why

The API can already create workspaces, boards, columns and members, but the web app has no screens for it: "Departamento de sistemas" exists only because a seed loads it. On 2026-12-31 the user put the demo deployment on hold until this gap is closed.

## Scope

In: web screens over the existing API, in the order the user accepted (T1 to T4). Design references: `docs/design/ui-redesign/board-empty.png`, `home.png`, and the Pencil screen `Tablero · Compartir`.

Out: Kanban, calendar, "Mi trabajo", global search, sidebar board search, templates, demo deployment (paused; `db:deploy:demo` is in PR #21).

## Constraints

- No API, schema or shared contract changes unless a task proves one is needed; stop and report instead.
- The API stays the only permission authority; the web hides or explains what it would refuse.
- Creates send an `Idempotency-Key` through the existing helpers.
- Code and comments in English; UI copy in neutral Spanish ("usted"). `127.0.0.1`, never `localhost`.
- Existing tokens and dialog styles, light and dark. No new dependencies.

## Tasks

- [x] T1 Create workspaces and boards: sidebar and home entry points, dialogs, open the new board with a first group.
- [x] T2 Columns. One PR, stacked on T1.
  - [x] T2a Type picker from a "+" at the end of the table header, visible in empty groups too; one click adds the column with a usable default title and settings.
  - [x] T2b Column menu: rename, edit status labels and dropdown options, number format, move left or right, archive.
- [ ] T3 Share: members dialog, add people, change roles, remove access. Includes adding people to a workspace: found in T1, no screen does it, and without it a new user or a non-member admin cannot be added to a board or create one.
- [ ] T4 Rename and archive boards and groups; edit the board description and visibility.

Checks per task: RTL + MSW tests written first, full web suite, typecheck, lint, format and build. A browser check belongs to the human.

## Delivery

Strategy: `auto-chain`, stacked to main, one PR per task. Forecast: 400 to 700 authored lines per task.

## Progress

- 2026-12-31: plan created. T1 route: delegated direct (2+ non-trivial files).
- 2026-12-31: T1 done in `47ef6b5`. RED: 23 of 23 tests in `create-board.test.tsx` failed before the code. GREEN: 23 of 23, and the full web suite 228 of 228; typecheck, lint (one known warning), build and `format:check` passed. Closing the dialog during a request cancels only the navigation. The first group uses the board id as its `Idempotency-Key`, so a replayed create adds no second group. Pending: browser check by the human (light, dark, narrow viewport). Gap: the web has no screen to add workspace members, so a global admin who gets the non-member 409 still needs the API.

- 2026-12-31: T1 parent check in Chromium against the local API (light, dark, 375 px): focus moves in and returns, a created board opens with its group, no console errors. Found and fixed: long board names widened the sidebar list (scroll width 263 = client width after the fix). Web 228/228, typecheck, lint, format and build ok. Test boards archived. Not checked in the browser: workspace creation.

- 2026-12-31: T1 native review (medium, base `origin/main`): granted, one reliability lens, approved and acknowledged (lineage `review-316e361711d68aac`). Two warnings: key rotation after a successful create has no test (checked in `api.ts:177`: it does rotate); focus falls to the body when the empty-state button that opened the dialog disappears (minor, open).

- 2026-12-31: T2 started. Route: delegated direct (table header, dialogs, styles and tests). The user confirmed the plan order after hitting the non-member message as a system administrator; adding people to a workspace stays in T3.

- 2026-12-31: T2a done in `533543f`, T2b in `4bd196b`. RED: 20 of 20 tests in `columns.test.tsx` failed before T2a, and the 20 added for T2b failed before T2b. GREEN: 40 of 40; final full web run 268 of 268; typecheck, lint (one known warning), build and `format:check` passed. About 2,200 added lines (840 of them tests), over the forecast: the picker, five dialogs and their styles. Decisions: the picker and the menu are modal dialogs next to their button, so no scrolling table clips them; archiving uses `DELETE`, which is safe to repeat; a removed label in a filter reads "Valor no disponible".
- 2026-12-31: T2 gaps. Browser check by the parent pending (light, dark, narrow viewport, popover position). `notifications.test.tsx` > "toggles an entry between read and unread" fails at random, also before T2 and when its file runs alone; not fixed here. Saving labels or options sends the whole list, so the last of two simultaneous owners wins. A task whose only status was a removed label keeps the old id in the API until someone picks a new value, so "está vacío" does not match it.

- 2026-12-31: T2 parent check in Chromium against the local API (light, dark, 375 px): all eight types added to an empty group, dropdown options, label removal warning, move, archive and focus return; order kept after a reload, no console errors, no page overflow. The test board was archived. Open: the task name column scrolls out of view on wide boards; `notifications.test.tsx` "toggles an entry between read and unread" is flaky (cause not confirmed).

- 2026-12-31: T2 native review (medium, base T1): granted, one reliability lens, approved and acknowledged (lineage `review-f6d1d40a82720c92`). Advisory, open: no test for a request that finishes after another panel opened; the popover does not follow a scroll of the table while open; focus return waits one timer tick.
- 2026-12-31: flaky "toggles an entry between read and unread" explained and fixed: with `pnpm dev` running, unhandled test requests reached it and its 401 ended the next test's session. `onUnhandledFrame: 'error'` in `test/support.tsx`: 3/15 failures before, 0/45 after; web 268/268 four times with the dev server up.

## Next step

T3 (share, including adding people to a workspace) after the T2 PR.
