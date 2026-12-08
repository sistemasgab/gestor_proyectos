import { successorOwners } from '../access/ownership.js';
import { send } from '../access/response.js';
import { createIdempotently } from '../idempotency/index.js';
import { getPrismaClient } from '@gab/db';
import {
  boardDetailSchema,
  boardSchema,
  boardMemberSchema,
  boardPersonSchema,
  paginatedResponseSchema,
  addBoardMemberSchema,
  authUserIdSchema,
  boardListQuerySchema,
  boardMemberRoleSchema,
  createBoardSchema,
  domainIdSchema,
  updateBoardSchema,
} from '@gab/shared';
import { Router } from 'express';
import { AppError } from '../errors.js';
import {
  assertWritable,
  boardAccess,
  conflict,
  forbidden,
  missing,
  mutate,
  createMembership,
  visibleBoards,
  workspaceAccess,
} from '../access/index.js';
import { page, pageQuery } from '../access/page.js';

export const boards = Router();
boards.get('/', async (req, res) => {
  const { workspaceId } = boardListQuerySchema.parse(req.query);
  const scope = 'boards:' + workspaceId;
  const { after, limit } = pageQuery(req.query, scope, domainIdSchema);
  const actor = res.locals.user;
  const rows = await getPrismaClient().$transaction(
    async (db) => {
      await workspaceAccess(db, actor, workspaceId);
      return db.board.findMany({
        where: {
          ...visibleBoards(actor),
          workspaceId,
          id: { gt: after },
        },
        orderBy: { id: 'asc' },
        take: limit + 1,
      });
    },
    { isolationLevel: 'RepeatableRead' },
  );
  send(
    res,
    paginatedResponseSchema(boardSchema),
    page(rows, limit, scope, (x) => x.id),
  );
});
boards.post('/', async (req, res) => {
  const data = createBoardSchema.parse(req.body),
    actor = res.locals.user;
  await createIdempotently(req, res, boardSchema, async (db) => {
    const { workspace } = await workspaceAccess(db, actor, data.workspaceId);
    assertWritable(workspace.archivedAt);
    // The creator becomes the board's owner, and only workspace members are
    // effective owners; a global admin must join the workspace first.
    if (!workspace.members.length)
      throw conflict('Creator must belong to the workspace');
    return db.board.create({
      data: {
        ...data,
        ownerId: actor.id,
        members: { create: { userId: actor.id, role: 'owner' } },
      },
    });
  });
});
boards.get('/:boardId', async (req, res) => {
  const { board, role, capabilities, archived } = await boardAccess(
    getPrismaClient(),
    res.locals.user,
    domainIdSchema.parse(req.params.boardId),
  );
  send(res, boardDetailSchema, { ...board, role, capabilities, archived });
});
boards.patch('/:boardId', async (req, res) => {
  const id = domainIdSchema.parse(req.params.boardId);
  send(
    res,
    boardSchema,
    await mutate(async (db) => {
      const patch = updateBoardSchema.parse(req.body);
      await boardAccess(
        db,
        res.locals.user,
        id,
        patch.archived === undefined ? 'board.update' : 'board.archive',
        patch,
      );
      return db.board.update({
        where: { id },
        data: {
          name: patch.name,
          visibility: patch.visibility,
          description: patch.description,
          archivedAt:
            patch.archived === undefined
              ? undefined
              : patch.archived
                ? new Date()
                : null,
        },
      });
    }),
  );
});
boards.delete('/:boardId', async (req, res) => {
  const id = domainIdSchema.parse(req.params.boardId);
  await mutate(async (db) => {
    const { board } = await boardAccess(
      db,
      res.locals.user,
      id,
      'board.archive',
    );
    if (board.archivedAt) return;
    await db.board.update({ where: { id }, data: { archivedAt: new Date() } });
  });
  res.sendStatus(204);
});
boards.get('/:boardId/members', async (req, res) => {
  const boardId = domainIdSchema.parse(req.params.boardId);
  const scope = 'board-members:' + boardId;
  const { after, limit } = pageQuery(req.query, scope, authUserIdSchema);
  const rows = await getPrismaClient().$transaction(
    async (db) => {
      const { capabilities } = await boardAccess(db, res.locals.user, boardId);
      if (!capabilities.includes('board.members.manage')) throw forbidden();
      return db.boardMember.findMany({
        where: { boardId, userId: { gt: after } },
        orderBy: { userId: 'asc' },
        take: limit + 1,
      });
    },
    { isolationLevel: 'RepeatableRead' },
  );
  send(
    res,
    paginatedResponseSchema(boardMemberSchema),
    page(rows, limit, scope, (x) => x.userId),
  );
});
// Active users with board.view through membership, as boardAccess grants it:
// workspace members who are board members, or any workspace member when the
// board is workspace-visible; on archived content, only board owners. Global
// admins see every board but are listed only through their own memberships;
// they are not people "on" the board.
function boardPeople(
  board: { id: string; workspaceId: string; visibility: string },
  archived: boolean,
) {
  return {
    OR: [{ banned: false }, { banned: null }],
    workspaceMemberships: { some: { workspaceId: board.workspaceId } },
    ...(archived
      ? {
          boardMemberships: {
            some: { boardId: board.id, role: 'owner' as const },
          },
        }
      : board.visibility === 'workspace'
        ? {}
        : { boardMemberships: { some: { boardId: board.id } } }),
  };
}
boards.get('/:boardId/people', async (req, res) => {
  const boardId = domainIdSchema.parse(req.params.boardId);
  const scope = 'board-people:' + boardId;
  // Names are unbounded, so the cursor carries only the boundary user's id and
  // the seek reads its current name.
  const { after, limit } = pageQuery(req.query, scope, authUserIdSchema);
  const rows = await getPrismaClient().$transaction(
    async (db) => {
      const { board, archived } = await boardAccess(
        db,
        res.locals.user,
        boardId,
      );
      const eligible = boardPeople(board, archived);
      // The boundary must be on the roster, so a forged cursor reveals nothing
      // about accounts the caller cannot list.
      const boundary = after
        ? await db.user.findFirst({
            where: { ...eligible, id: after },
            select: { name: true },
          })
        : undefined;
      if (boundary === null)
        throw new AppError('VALIDATION_ERROR', 400, 'Invalid cursor');
      return db.user.findMany({
        where: {
          ...eligible,
          ...(boundary && {
            AND: [
              {
                OR: [
                  { name: { gt: boundary.name } },
                  { name: boundary.name, id: { gt: after } },
                ],
              },
            ],
          }),
        },
        select: { id: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: limit + 1,
      });
    },
    { isolationLevel: 'RepeatableRead' },
  );
  send(
    res,
    paginatedResponseSchema(boardPersonSchema),
    page(rows, limit, scope, (x) => x.id),
  );
});
boards.post('/:boardId/members', async (req, res) => {
  const boardId = domainIdSchema.parse(req.params.boardId);
  send(
    res.status(201),
    boardMemberSchema,
    await mutate(async (db) => {
      const { board } = await boardAccess(
        db,
        res.locals.user,
        boardId,
        'board.members.manage',
      );
      const member = addBoardMemberSchema.parse(req.body);
      if (
        !(await db.workspaceMember.findUnique({
          where: {
            workspaceId_userId: {
              workspaceId: board.workspaceId,
              userId: member.userId,
            },
          },
        }))
      )
        throw conflict('User must belong to the workspace');
      return createMembership(
        db.boardMember.create({ data: { boardId, ...member } }),
      );
    }),
  );
});
for (const method of ['patch', 'delete'] as const)
  boards[method]('/:boardId/members/:userId', async (req, res) => {
    const boardId = domainIdSchema.parse(req.params.boardId),
      userId = authUserIdSchema.parse(req.params.userId);
    const result = await mutate(async (db) => {
      const { board } = await boardAccess(
        db,
        res.locals.user,
        boardId,
        'board.members.manage',
      );
      const where = { boardId_userId: { boardId, userId } };
      const member = await db.boardMember.findUnique({ where });
      if (!member) throw missing();
      const role =
        method === 'patch'
          ? boardMemberRoleSchema.parse(req.body).role
          : undefined;
      if (member.role === 'owner' && role !== 'owner') {
        const owners = successorOwners(board.workspaceId, userId);
        const successor = await db.boardMember.findFirst({
          ...owners,
          where: { ...owners.where, boardId },
        });
        if (!successor) throw conflict('Board must retain an owner');
        if (board.ownerId === userId)
          await db.board.update({
            where: { id: boardId },
            data: { ownerId: successor.userId },
          });
      }
      if (role) return db.boardMember.update({ where, data: { role } });
      await db.boardMember.delete({ where });
    });
    if (result) send(res, boardMemberSchema, result);
    else res.sendStatus(204);
  });
