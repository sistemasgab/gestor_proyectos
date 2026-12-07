import { revokeWorkspaceBoardAccess } from '../access/ownership.js';
import { send } from '../access/response.js';
import { createIdempotently } from '../idempotency/index.js';
import { getPrismaClient } from '@gab/db';
import {
  workspaceSchema,
  workspaceMemberSchema,
  paginatedResponseSchema,
  addWorkspaceMemberSchema,
  authUserIdSchema,
  createWorkspaceSchema,
  domainIdSchema,
  updateWorkspaceSchema,
  workspaceMemberRoleSchema,
} from '@gab/shared';
import { Router } from 'express';
import {
  assertWritable,
  conflict,
  forbidden,
  missing,
  mutate,
  createMembership,
  workspaceAccess,
} from '../access/index.js';
import { page, pageQuery } from '../access/page.js';

export const workspaces = Router();
workspaces.get('/', async (req, res) => {
  const actor = res.locals.user;
  const scope = 'workspaces';
  const { after, limit } = pageQuery(req.query, scope, domainIdSchema);
  const rows = await getPrismaClient().workspace.findMany({
    where: {
      archivedAt: null,
      id: { gt: after },
      ...(actor.role === 'admin'
        ? {}
        : { members: { some: { userId: actor.id } } }),
    },
    orderBy: { id: 'asc' },
    take: limit + 1,
  });
  send(
    res,
    paginatedResponseSchema(workspaceSchema),
    page(rows, limit, scope, (x) => x.id),
  );
});
workspaces.post('/', async (req, res) => {
  if (res.locals.user.role !== 'admin') throw forbidden();
  const { name } = createWorkspaceSchema.parse(req.body);
  await createIdempotently(req, res, workspaceSchema, (db) =>
    db.workspace.create({
      data: {
        name,
        members: { create: { userId: res.locals.user.id, role: 'admin' } },
      },
    }),
  );
});
workspaces.patch('/:workspaceId', async (req, res) => {
  const id = domainIdSchema.parse(req.params.workspaceId);
  send(
    res,
    workspaceSchema,
    await mutate(async (db) => {
      const { workspace } = await workspaceAccess(
        db,
        res.locals.user,
        id,
        true,
      );
      const patch = updateWorkspaceSchema.parse(req.body);
      assertWritable(workspace.archivedAt, patch);
      return db.workspace.update({
        where: { id },
        data: {
          name: patch.name,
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
workspaces.get('/:workspaceId/members', async (req, res) => {
  const workspaceId = domainIdSchema.parse(req.params.workspaceId);
  const scope = 'workspace-members:' + workspaceId;
  const { after, limit } = pageQuery(req.query, scope, authUserIdSchema);
  const rows = await getPrismaClient().$transaction(
    async (db) => {
      await workspaceAccess(db, res.locals.user, workspaceId, true);
      return db.workspaceMember.findMany({
        where: { workspaceId, userId: { gt: after } },
        orderBy: { userId: 'asc' },
        take: limit + 1,
      });
    },
    { isolationLevel: 'RepeatableRead' },
  );
  send(
    res,
    paginatedResponseSchema(workspaceMemberSchema),
    page(rows, limit, scope, (x) => x.userId),
  );
});
workspaces.post('/:workspaceId/members', async (req, res) => {
  const workspaceId = domainIdSchema.parse(req.params.workspaceId);
  send(
    res.status(201),
    workspaceMemberSchema,
    await mutate(async (db) => {
      const { workspace } = await workspaceAccess(
        db,
        res.locals.user,
        workspaceId,
        true,
      );
      assertWritable(workspace.archivedAt);
      const member = addWorkspaceMemberSchema.parse(req.body);
      if (
        !(await db.user.findUnique({
          where: { id: member.userId },
          select: { id: true },
        }))
      )
        throw missing();
      return createMembership(
        db.workspaceMember.create({ data: { workspaceId, ...member } }),
      );
    }),
  );
});
for (const method of ['patch', 'delete'] as const)
  workspaces[method]('/:workspaceId/members/:userId', async (req, res) => {
    const workspaceId = domainIdSchema.parse(req.params.workspaceId),
      userId = authUserIdSchema.parse(req.params.userId);
    const result = await mutate(async (db) => {
      const { workspace } = await workspaceAccess(
        db,
        res.locals.user,
        workspaceId,
        true,
      );
      // Removal only revokes access, so it must not require reactivating an
      // archived workspace (which would briefly restore its boards to readers).
      if (method === 'patch') assertWritable(workspace.archivedAt);
      const where = { workspaceId_userId: { workspaceId, userId } };
      const member = await db.workspaceMember.findUnique({ where });
      if (!member) throw missing();
      const role =
        method === 'patch'
          ? workspaceMemberRoleSchema.parse(req.body).role
          : undefined;
      if (method === 'delete')
        await revokeWorkspaceBoardAccess(
          db,
          res.locals.user,
          workspace,
          userId,
        );
      if (
        member.role === 'admin' &&
        role !== 'admin' &&
        (await db.workspaceMember.count({
          where: { workspaceId, role: 'admin' },
        })) === 1
      )
        throw conflict('Workspace must retain an administrator');
      if (role) return db.workspaceMember.update({ where, data: { role } });
      await db.workspaceMember.delete({ where });
    });
    if (result) send(res, workspaceMemberSchema, result);
    else res.sendStatus(204);
  });
