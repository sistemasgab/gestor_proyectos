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
  workspaceId: string,
  userId: string,
) {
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
      members: { ...successorOwners(workspaceId, userId), take: 1 },
    },
  });
  const blocked = owned
    .filter((board) => !board.members.length)
    .map(({ id, name }) => ({ id, name }));
  if (blocked.length)
    throw new AppError(
      'LAST_BOARD_OWNER',
      409,
      'Transfer board ownership before removing this workspace member',
      blocked,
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
