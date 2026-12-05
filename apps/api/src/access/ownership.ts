import type { SessionUser } from '../auth.js';
import { AppError } from '../errors.js';
import type { AccessDb } from './index.js';

// A board role only takes effect while its user belongs to the workspace.
export function successorOwners(workspaceId: string, departingUserId: string) {
  return {
    where: {
      role: 'owner' as const,
      userId: { not: departingUserId },
      user: { workspaceMemberships: { some: { workspaceId } } },
    },
    orderBy: [{ createdAt: 'asc' as const }, { userId: 'asc' as const }],
    select: { userId: true },
  };
}

export async function revokeWorkspaceBoardAccess(
  db: AccessDb,
  actor: SessionUser,
  workspace: { id: string; archivedAt: Date | null },
  userId: string,
) {
  const workspaceId = workspace.id;
  const owned = await db.board.findMany({
    where: {
      workspaceId,
      OR: [
        { ownerId: userId },
        { members: { some: { userId, role: 'owner' } } },
      ],
    },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      name: true,
      ownerId: true,
      visibility: true,
      archivedAt: true,
      members: { ...successorOwners(workspaceId, userId), take: 1 },
    },
  });
  const blocked = owned.filter((board) => !board.members.length);
  if (blocked.length)
    throw new AppError(
      'LAST_BOARD_OWNER',
      409,
      'Transfer board ownership before removing this workspace member',
      await readableBoards(db, actor, workspace, blocked),
    );

  for (const board of owned) {
    if (board.ownerId === userId)
      await db.board.update({
        where: { id: board.id },
        data: { ownerId: board.members[0]!.userId },
      });
  }
  await db.boardMember.deleteMany({
    where: { userId, board: { workspaceId } },
  });
}

// The removal guard applies to every board, but its details follow boardAccess
// read rules so a workspace administrator cannot learn about hidden boards.
async function readableBoards(
  db: AccessDb,
  actor: SessionUser,
  workspace: { archivedAt: Date | null },
  boards: {
    id: string;
    name: string;
    visibility: string;
    archivedAt: Date | null;
  }[],
) {
  const roles = new Map(
    (
      await db.boardMember.findMany({
        where: { userId: actor.id, boardId: { in: boards.map((b) => b.id) } },
        select: { boardId: true, role: true },
      })
    ).map((m) => [m.boardId, m.role]),
  );
  return boards
    .filter((board) => {
      if (actor.role === 'admin') return true;
      const role =
        roles.get(board.id) ??
        (board.visibility === 'workspace' ? 'viewer' : undefined);
      const archived = board.archivedAt || workspace.archivedAt;
      return role && (!archived || role === 'owner');
    })
    .map(({ id, name }) => ({ id, name }));
}
