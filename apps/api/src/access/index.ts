import { getPrismaClient } from '@gab/db';
import {
  boardCapabilities,
  type BoardAction,
  type BoardRole,
} from '@gab/shared';
import type { SessionUser } from '../auth.js';
import { AppError } from '../errors.js';

export type AccessDb = Parameters<
  Parameters<ReturnType<typeof getPrismaClient>['$transaction']>[0]
>[0];
export const missing = () =>
  new AppError('NOT_FOUND', 404, 'Resource not found');
export const forbidden = () =>
  new AppError('FORBIDDEN', 403, 'Insufficient permissions');
export const conflict = (message: string) =>
  new AppError('CONFLICT', 409, message);

type AdapterCause = { kind?: string; originalCode?: string };

// With the pg driver adapter a serialization failure surfaces as P2034, as a
// Prisma error wrapping a driver error, or (when COMMIT fails) as a bare
// DriverAdapterError; all carry Postgres 40001/40P01 or TransactionWriteConflict.
function isWriteConflict(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  if ('code' in error && error.code === 'P2034') return true;
  const e = error as {
    cause?: AdapterCause;
    meta?: { driverAdapterError?: { cause?: AdapterCause } };
  };
  return [e.meta?.driverAdapterError?.cause, e.cause].some(
    (cause) =>
      cause?.kind === 'TransactionWriteConflict' ||
      cause?.originalCode === '40001' ||
      cause?.originalCode === '40P01',
  );
}

function prismaCode(error: unknown) {
  return error && typeof error === 'object' && 'code' in error
    ? error.code
    : undefined;
}

export async function createMembership<T>(creation: Promise<T>) {
  try {
    return await creation;
  } catch (error) {
    if (prismaCode(error) === 'P2002')
      throw conflict('Membership already exists');
    throw error;
  }
}

type Operation<T> = (db: AccessDb) => Promise<T>;
function serializable<T>(operation: Operation<T>) {
  return getPrismaClient().$transaction(operation, {
    isolationLevel: 'Serializable',
  });
}
// Membership and archive checks must share a serial order with the mutation.
// Retry write conflicts from simultaneous last-owner/administrator changes.
export async function mutate<T>(
  operation: Operation<T>,
  run: (operation: Operation<T>) => Promise<T> = serializable,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run(operation);
    } catch (error) {
      if (isWriteConflict(error)) {
        if (attempt < 2) continue;
        throw conflict('Concurrent change; retry');
      }
      const code = prismaCode(error);
      if (code === 'P2002') throw conflict('Unique constraint conflict');
      if (code === 'P2025') throw missing();
      throw error;
    }
  }
}
export function assertWritable(
  archivedAt: Date | null,
  patch?: { archived?: boolean },
) {
  if (
    archivedAt &&
    !(patch?.archived === false && Object.keys(patch).length === 1)
  )
    throw conflict('Resource is archived');
}
export async function workspaceAccess(
  db: AccessDb,
  actor: SessionUser,
  id: string,
  manage = false,
) {
  const workspace = await db.workspace.findUnique({
    where: { id },
    include: {
      members: { where: { userId: actor.id }, select: { role: true } },
    },
  });
  const role = actor.role === 'admin' ? 'admin' : workspace?.members[0]?.role;
  if (!workspace || !role || (workspace.archivedAt && role !== 'admin'))
    throw missing();
  if (manage && role !== 'admin') throw forbidden();
  return { workspace, role };
}
export async function boardAccess(
  db: AccessDb,
  actor: SessionUser,
  id: string,
  action: BoardAction = 'board.view',
  patch?: { archived?: boolean },
) {
  const row = await db.board.findUnique({
    where: { id },
    include: {
      workspace: {
        select: {
          archivedAt: true,
          members: { where: { userId: actor.id }, select: { role: true } },
        },
      },
      members: { where: { userId: actor.id }, select: { role: true } },
    },
  });
  if (!row) throw missing();
  const { workspace, members, ...board } = row;
  const workspaceRole =
    actor.role === 'admin' ? 'admin' : workspace.members[0]?.role;
  if (!workspaceRole) throw missing();
  const role: BoardRole | undefined =
    actor.role === 'admin'
      ? 'owner'
      : (members[0]?.role ??
        (board.visibility === 'workspace' ? 'viewer' : undefined));
  if (!role || ((board.archivedAt || workspace.archivedAt) && role !== 'owner'))
    throw missing();
  const capabilities = boardCapabilities[role];
  if (!capabilities.includes(action)) throw forbidden();
  // DELETE requests board.archive without a patch; repeating it performs no write.
  const alreadyArchived =
    action === 'board.archive' && !patch && board.archivedAt;
  // Archived content is read-only, but access stays manageable so an owner can
  // hand off ownership (e.g. before offboarding) without unarchiving the board
  // or its workspace, which would briefly restore access to other readers.
  if (
    action !== 'board.view' &&
    action !== 'board.members.manage' &&
    !alreadyArchived
  ) {
    assertWritable(workspace.archivedAt);
    assertWritable(
      board.archivedAt,
      action === 'board.archive' ? patch : undefined,
    );
  }
  const archived = Boolean(board.archivedAt || workspace.archivedAt);
  return { board, role, workspaceRole, capabilities, archived };
}
// Match boardAccess visibility, except lists omit archived boards even for owners,
// who may still read them by id.
export function visibleBoards(actor: SessionUser) {
  return {
    archivedAt: null,
    workspace: {
      archivedAt: null,
      ...(actor.role === 'admin'
        ? {}
        : { members: { some: { userId: actor.id } } }),
    },
    ...(actor.role === 'admin'
      ? {}
      : {
          OR: [
            { visibility: 'workspace' as const },
            { members: { some: { userId: actor.id } } },
          ],
        }),
  };
}
