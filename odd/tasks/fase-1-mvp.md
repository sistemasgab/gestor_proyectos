# Feature: Phase 1 — Usable MVP

Locator: `odd/tasks/fase-1-mvp.md` · Engram mirror: `odd/fase-1-mvp/tasks`
Source of truth for scope: `PLAN.md` §14 "Fase 1" (lines 421-437), plus §4 data model (:138-205), §5 permissions (:254-261), §7 API (:265-289), §10 files (:327-337), §11 tests (:341-364), §16 open decisions (:488-503).

## Objective

Operate a board equivalent to monday's _Departamento de sistemas_ (groups, assignee, status, priority, date, notes, files and comments) without monday — locally first; demo deploy (Phase 0 T10) stays pending by user choice.

## Done when (from PLAN.md:437 + :413)

A user can run the reference board end to end in the local environment: groups, assignee, status, priority, date, notes, files and comments. Core logic has automated tests, and one manual pass of the main flow is recorded.

## Decisions

- Multi-company (PLAN pendiente #4, user 2026-12-04): one instance, shared users; each company is a `Workspace` with `WorkspaceMember`; users only see boards of workspaces they belong to; a user may belong to several workspaces.
- Notifications (PLAN pendiente #1, user 2026-12-04): in-app (bell) **and** email on assignment and comment; email is async best-effort through the existing `EmailSender` port with a per-user opt-out.
- Defaults (proposed by parent, confirmed by user 2026-12-04):
  - IDs: Postgres `uuid` for every domain table (matches `ActivityLog`).
  - Ordering: fractional-index string `position` for groups (per board) and items (per group), so drag and drop updates one row.
  - Pagination: cursor-based on list endpoints.
  - Assignee: the "people" column type; its JSONB value is an array of user ids. "Responsable" in the reference board is a people column.
  - Deletion: boards and items are archived (`archivedAt`), not hard-deleted, in Phase 1 (avoids orphaned R2 objects, PLAN pendiente #8).
  - Board role matrix: owner = everything incl. columns, members, archive board; editor = groups, items, values, comments, files; commenter = view + comment; viewer = view. Global admin can manage every workspace and board.
  - Workspace roles: `admin | member`; workspace members can create boards in that workspace.
  - Files: 25 MB max; common documents and images only (exact MIME list in `packages/shared`).
  - Real time: refetch on mutate plus a gentle poll of the open board (PLAN :323).
  - Local S3: choose a pullable S3-compatible emulator in the files task (MinIO image is no longer pullable); CI unit tests use an S3 double (PLAN :345).

## Constraints

- Stack fixed in PLAN.md §2. Code, identifiers, comments, docs in English; UI and email copy in neutral Spanish ("usted").
- Use `127.0.0.1`, never `localhost`. Mailpit only; no real email, R2 or production DB from local/CI.
- Every change ships as its own branch + PR to `main`; a human approves and merges (ruleset on `main`: 1 approval + `check` green + up to date).

## Delivery

- Forecast: ~6,000+ authored changed lines → well over ~400; each task is one PR slice to `main` (stacked-to-main), opened by Claude, merged by a human.
- Writer: Codex CLI (`codex exec`) as bounded writer per task when suitable; Claude orchestrates and verifies.

## Tasks

- [x] T1 Data model + migration: Workspace, WorkspaceMember, Board, BoardMember, Group, Column, Item (`parentId` nullable, unused), ColumnValue (JSONB, unique item+column), Comment, File, Notification (+ user notification-email preference); indexes from PLAN :205; Zod schemas per column type in `packages/shared`. Check: migrate deploy, Prisma validate, shared unit tests.
- [x] T2 Authorization core + workspaces/boards API: permission matrix (shared + API), workspaces CRUD + members, boards CRUD/archive + members. Check: Supertest incl. permission denials.
- [x] T3 Groups, columns and items API: create, rename, reorder (fractional), move item between groups, archive. Check: Supertest.
- [x] T4 Column values + item listing: `PATCH /v1/items/:itemId/columns/:columnId` validated per type; list items with filters and grouping translated to parameterized SQL; cursor pagination. Check: Vitest (filter translation) + Supertest.
- [ ] T5 Comments + minimal activity log writes for item changes. Check: Supertest.
- [ ] T6 Notifications: create on assign/comment, in-app list + mark read, email via `EmailSender` with opt-out. Check: Supertest + Mailpit.
- [ ] T7 Files: local S3 emulator in compose, presigned upload + confirm + download, limits from `shared`. Check: Vitest (S3 double) + integration against the emulator.
- [ ] T8 Web: workspace/board navigation and board table (TanStack Table) with groups. Check: RTL + MSW.
- [ ] T9 Web: cell editors per column type + item detail panel. Check: RTL + MSW.
- [ ] T10 Web: filters, grouping and drag-and-drop reorder (dnd-kit). Check: RTL + MSW.
- [ ] T11 Web: comments, files and notifications bell. Check: RTL + MSW.
- [ ] T12 Reference board seed ("Departamento de sistemas") + Playwright E2E of the main flow + recorded manual pass. Check: Playwright locally.

## Progress

- 2026-12-04: PLAN mapped (read-only explorer). User chose local-first (Phase 1 before T10 demo), Workspace per company, and in-app + email notifications. Feature document created on `feat/fase-1-t1-data-model`.

- 2026-12-04: T1 done by Codex (`done`), route delegated (2+ non-trivial files). Migration `20261204000000_phase1_domain` (Prisma-generated DDL + hand-added File parent CHECK), deployed to `gab` and `gab_test`, `prisma migrate diff` reports no drift. `packages/shared/src/columns.ts`: enum schemas, per-type settings/value schemas, `parseColumnValue` with settings cross-checks, file limits (25 MB, no SVG). RED: 17 new shared tests failed before implementation → GREEN. DB constraint tests (unique item+column, File CHECK) in `apps/api/test/domain-schema.integration.test.ts`; API DB test files run serially; auth suite truncation updated. Referential actions: required authors `Restrict`, optional actors/updaters `SetNull`, memberships/preferences/values/notifications cascade with their owner. Parent checks: lint 0, typecheck 0, format 0, `CI=1 pnpm test` 7/7 tasks (shared 24, web 27, db 4, api 73); migration has no DROP and does not alter Better Auth tables.
- T2 handoff: enforce workspace membership before board access; create board + owner membership in one transaction.
- T1 review (`3a6b0ee`): risk `high`, consent granted, 4 lenses, approved without correction, acknowledged (lineage `review-30bc1d1f65ab1ddd`). Non-blocking findings R3-001 (cross-board references allowed), R4-001 (File parent indexes), R2-001 (referential-action comment mismatch), R2-002 (`files` value rejection undocumented) → all addressed in T1b.

- 2026-12-04: T1b hardened board-scoped item, value, and file references and indexed file lookups. Migration `20261204010000_phase1_integrity` deployed to `gab_test` and `gab` with no Prisma drift. Three cross-board cases failed before the change; all seven domain integration tests now pass.
- T1b commit `9627466`; File same-board via nullable `boardId` + composite FKs + CHECK (`boardId` required iff `itemId` or `columnId`). Parent checks: `CI=1 pnpm test` 7/7 tasks; migration only swaps FKs and adds constraints/indexes. Assess on `3a6b0ee..9627466`: medium, `under_budget` (review pending in slice, not due).

- 2026-12-04: PR #2 review comment (Major): a file could reference an item on board A and a comment on board B. User decision: a file has exactly one parent (item or comment), per PLAN :201. Migration `20261204020000_file_single_parent` replaces the File CHECKs (`num_nonnulls(itemId, commentId) = 1`; `boardId` iff item; column requires item). Route inline (one migration + one test file). RED: 2 new rejection tests failed → GREEN 10/10; no drift on `gab`/`gab_test`; lint/typecheck/format 0; `CI=1 pnpm test` 7/7 tasks.
- 2026-12-04: PR #2 review comment: make the File constraint swap atomic. Verified valid by probe: Prisma `migrate deploy` does not wrap a migration in a transaction (a failing second statement left the first table created); with explicit `BEGIN`/`COMMIT` a failure rolls back fully and a success is recorded. Added `BEGIN`/`COMMIT` to `20261204020000_file_single_parent` (unmerged; local `_prisma_migrations` checksums refreshed on `gab`/`gab_test`). Fresh-database deploy + no drift; `CI=1 pnpm test` 7/7 tasks. Note: earlier migrations are also non-atomic; follow-up for future multi-statement migrations: wrap in `BEGIN`/`COMMIT`.

- 2026-12-04: T2 implemented the shared board capabilities, transactional access checks, and paginated workspace/board and membership routes. RED: 41 matrix cases and two API scenarios failed before implementation; all now pass, including an additional concurrent-removal check. Full CI has one outstanding assertion: the exact path list in `apps/api/test/app.test.ts:124` predates T2 and is outside the authorized edit surface.
- T2 parent follow-up (route delegated, Codex reported `partial`): updated the OpenAPI path inventory in `apps/api/test/app.test.ts`. The concurrent-removal test failed 5/5 locally (500 instead of 409): with the pg driver adapter a serialization failure surfaces as P2034, as a Prisma error wrapping a `TransactionWriteConflict`/40001 driver error, or as a bare `DriverAdapterError` when COMMIT fails; `mutate` only retried P2034. Added `isWriteConflict` covering all three (diagnosed by logging the real errors) → 5/5 passes. Parent checks: lint/typecheck/format/build 0, `CI=1 pnpm test` 7/7 tasks (shared 65, web 27, db 4, api all green). Endpoints: workspaces (list; create = global admin; patch/members = workspace admin), boards (list/create = workspace member; get = effective viewer; patch/archive/members = owner). Readability note: T2 integration tests are three long scenarios inside `auth.integration.test.ts`.

- 2026-12-04: T2b hardened workspace removal and effective board ownership, made repeated archive a no-op, and split access integration tests from auth. Five new integration cases failed before the fix; all passed afterward. Competing removals passed 5/5 independent runs.
- T2 review (`e1cbe04`): risk `high`, consent granted, 4 lenses, approved without correction, acknowledged (lineage `review-c0c7587571092f78`). Findings R1-001/R1-002/R3-001/R4-001/R4-002 (stale board roles after workspace removal; last-owner guard counting non-members), R4-003 (archive not retry-safe), R2-001/R2-002/R2-003, R3-002 → all addressed in T2b. User decision: removing a sole effective board owner from a workspace is blocked with 409 `LAST_BOARD_OWNER` listing the boards (no auto-transfer). Parent checks on T2b: lint/typecheck/format 0, `CI=1 pnpm test` 7/7 tasks (api 97, shared 65, web 27, db 4), concurrency scenario 5/5.
- T2b commit `fe4cd4b`. Review: risk `high`, consent granted, 4 lenses, approved without correction, acknowledged (lineage `review-43e8868f013ec77a`). R3-001 (parallel test files) disproven: `apps/api/vitest.config.ts` sets `fileParallelism: false`. Low follow-ups (non-blocking): R3-002 the `LAST_BOARD_OWNER` guard lists archived boards, which must be unarchived before transferring ownership — mention it in the error or allow member changes on archived boards; R4-001 bulk-update `ownerId` per successor instead of one query per board; R2-001 make the idempotent-archive path in `boardAccess` explicit; R2-002 rename `successorOwners` → `successorOwnerQuery`; R2-003 rename fixture `session` → `adminCookie`.
- 2026-12-04: PR #3 review comment (CodeRabbit): a global admin who is not a workspace member could create a board and become its only, non-effective owner. Verified valid (`workspaceAccess` maps any global admin to role `admin`). Fix inline: board creation requires the creator's WorkspaceMember row (409 `CONFLICT` otherwise). RED (201 instead of 409) → GREEN; boards suite 6/6; lint/typecheck/format 0; `CI=1 pnpm test` 7/7 tasks.
- 2026-12-04: PR #3 review comment (CodeRabbit): resource responses lacked `Cache-Control`. Verified valid (only reset-link set `no-store`; workspace/board data is per-user and revocable). Fix inline: `send()` sets `Cache-Control: no-store`. RED (header undefined) → GREEN; workspaces suite 4/4; lint/typecheck/format 0; `CI=1 pnpm test` 7/7 tasks.
- 2026-12-04: PR #3 architecture review (CodeRabbit): items 1–3 were already fixed (`945542c`, `9ea37b5`). Item 4 = T2b follow-up R3-002 (sole owner of an archived board blocks workspace removal, but archived boards rejected member changes). User decision: allow ownership/membership handoff on archived boards without unarchiving (owner/global admin only; content stays read-only and hidden). Fix inline in `boardAccess`: `board.members.manage` skips the board-archived writability check (workspace-archived still blocks). RED (409) → GREEN; boards + workspaces suites 11/11; lint/typecheck/format 0; `CI=1 pnpm test` 7/7 tasks.
- 2026-12-04: PR #3 architecture review (CodeRabbit), two minor findings, both verified valid. (1) `LAST_BOARD_OWNER` details exposed ids/names of private or archived boards to a workspace admin who cannot read them: the guard still covers every board, but details now follow `boardAccess` read rules. (2) An archived workspace had to be reactivated before removing any member: DELETE member now works while archived (role PATCH still blocked). Board handoff inside an archived workspace still requires reactivation. RED (3 boards listed; 409 on removal) → GREEN; workspaces + boards suites 13/13; lint/typecheck/format 0; `CI=1 pnpm test` 7/7 tasks.
- 2026-12-05: PR #3 architecture review (CodeRabbit). (1) minor, valid: a board ownership handoff inside an archived workspace required reactivating it. `board.members.manage` now skips both archived checks (content stays read-only). RED (409 on adding owner) → GREEN. (2) trivial, skipped: `LAST_BOARD_OWNER` with empty details reveals that the member solely owns some hidden board; that is the user-chosen removal guard itself, and no ids or names leak. Workspaces + boards suites 14/14; lint/typecheck/format 0; `CI=1 pnpm test` 7/7 tasks.
- 2026-12-05: T3 (delegated direct, Codex writer). First Codex run stopped without edits (its global worker-model profile was unavailable); rerun executing directly. Adds groups/columns/items routers, `apps/api/src/access/position.ts` (`fractional-indexing@4.0.0`, neighbor-id placement, `COLLATE "C"` ordering, archived keys reserved), shared `structure.ts` contracts + tests, OpenAPI paths. RED: 8/8 scenarios 404 → GREEN 9/9. Writer verification: lint 5/5, typecheck 8/8, format ok, `CI=1 pnpm test` 7/7 tasks (api 112, shared 68, web 27, db 4). Parent spot check: structure suite 9/9.
- T3 review (`98a2f19`): risk `medium`, `slice_budget_reached`, consent granted, 1 lens (reliability), approved, acknowledged (lineage `review-8b5fb4636e4f72ba`). Informational findings: R3-001 null neighbor only honored as prepend (stale "after X, end" accepted) → fixed: a null neighbor names that end and both-sided placements must be adjacent; R3-003 restoring an item inside an archived group → fixed (409); R3-004 list endpoints lacked denial assertions → tests added; R3-002 concurrent placement keys → skipped: allocation runs inside `mutate` (Serializable + retry), so conflicting sibling reads/writes abort and retry. RED (201/200 instead of 409) → GREEN; structure suite 11/11; lint/typecheck/format 0; `CI=1 pnpm test` 7/7 tasks.
- 2026-12-05: PR #4 review (CodeRabbit). Inline (items PATCH): an uppercase but identical `groupId` reallocated the position to the end; verified valid (`z.uuid()` keeps case, stored ids are lowercase) → compare lowercase. Architecture (minor, valid): archived groups/columns could not be rediscovered for restore → `GET .../groups|columns?archived=true` lists archived rows to maintainers (`group.write`/`column.write`, else 403); archived items become discoverable with T4 item listing. RED (position a2 vs a0; empty archived list) → GREEN; structure suite 14/14; lint/typecheck/format 0; `CI=1 pnpm test` 7/7 tasks.
- 2026-12-05: T4 (delegated direct, Codex writer). `PATCH /v1/items/:itemId/columns/:columnId` (typed value via `parseColumnValue`, `null` clears → 204, people must be workspace members → 409, archived item/column → 409, files column → 400); `GET /v1/boards/:boardId/items` (values per active column; order group position, item position, id with `COLLATE "C"` cursor; `groupId`, `q`, JSON `filter` (AND, max 10; contains/any_of/on/before/after/eq/lt/gt/is_empty/is_not_empty; `"me"`), `archived=true` for `item.write`). Filter translation in pure `apps/api/src/items/filters.ts` (bound params only; parent checked interpolations are placeholders or fixed operators). Migration `20261205000000_column_value_gin` (GIN jsonb_path_ops) applied to `gab` and `gab_test`, no drift. RED: 4 HTTP scenarios 404 + missing filter module → GREEN 6/6. Writer verification: prisma validate ok, lint 5/5, typecheck 8/8, format ok, `CI=1 pnpm test` 7/7 tasks (api 123). Parent spot check: items suites 6/6.
- T4 review (`c0a3c62`): risk `medium`, `slice_budget_reached`, consent granted, 1 lens (reliability), approved, acknowledged (lineage `review-cd13060fffaeb8dd`). R3-001 NUL in `q`/`contains` reached Postgres as 500 → fixed: shared `searchText` (max 200, no NUL) → 400; R3-002 cursor scope untested → test replays a cursor with another `q` and another actor (400). RED (500) → GREEN; items suite 5/5; lint/typecheck/format 0; `CI=1 pnpm test` 7/7 tasks.

## Next step

PR for T4 on `feat/fase-1-t4-values-listing` (human approval); then T5 (comments + activity log). Open design follow-up: idempotent creates (PR #4 trivial finding, skipped) — decide before T8.
