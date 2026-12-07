import {
  onComment,
  type ScheduleNotifications,
} from '../notifications/create.js';
import { Router } from 'express';
import {
  activityPageSchema,
  commentPageSchema,
  commentSchema,
  commentBodySchema,
  domainIdSchema,
} from '@gab/shared';
import {
  mutate,
  boardAccess,
  missing,
  forbidden,
  conflict,
  assertWritable,
  type AccessDb,
} from '../access/index.js';
import { send } from '../access/response.js';
import { createIdempotently } from '../idempotency/index.js';
import type { SessionUser } from '../auth.js';
import { logActivity } from '../items/activity.js';
import { itemFeed } from '../items/feed.js';
import type { DiscardObjects } from '../files/routes.js';

export const itemFeeds = Router();
export const comments = Router();

itemFeeds.get('/:itemId/comments', async (req, res) => {
  const id = domainIdSchema.parse(req.params.itemId);
  send(
    res,
    commentPageSchema,
    await itemFeed('comments', id, res.locals.user, req.query),
  );
});
itemFeeds.get('/:itemId/activity', async (req, res) => {
  const id = domainIdSchema.parse(req.params.itemId);
  send(
    res,
    activityPageSchema,
    await itemFeed('activity', id, res.locals.user, req.query),
  );
});
export function createComment(schedule: ScheduleNotifications) {
  return Router().post('/:itemId/comments', async (req, res) => {
    const id = domainIdSchema.parse(req.params.itemId),
      actor = res.locals.user;
    await createIdempotently(
      req,
      res,
      commentSchema,
      async (db) => {
        const item = await db.item.findUnique({ where: { id } });
        if (!item) throw missing();
        const { board } = await boardAccess(
          db,
          actor,
          item.boardId,
          'comment.write',
        );
        assertWritable(item.archivedAt);
        const { body } = commentBodySchema.parse(req.body);
        const comment = await db.comment.create({
          data: { itemId: item.id, authorId: actor.id, body },
        });
        await logActivity(db, item.id, actor.id, {
          action: 'comment.created',
          metadata: { commentId: comment.id },
        });
        return {
          row: comment,
          deliveries: await onComment(db, board, item, actor.id, comment.id),
        };
      },
      // A replay never schedules the notification emails again.
      { response: (r) => r.row, after: (r) => schedule(r.deliveries) },
    );
  });
}

async function writableComment(
  db: AccessDb,
  actor: SessionUser,
  id: string,
  operation: 'edit' | 'delete',
) {
  const comment = await db.comment.findUnique({
    where: { id },
    include: { item: true },
  });
  if (!comment) throw missing();
  if (operation === 'edit' && actor.id !== comment.authorId) {
    await boardAccess(db, actor, comment.item.boardId);
    throw forbidden();
  }
  // Owners and global admins may moderate archived content without restoring
  // it: viewing an archived board already requires the owner role. Archived
  // content keeps its files, so a comment with attachments stays.
  if (operation === 'delete') {
    const { capabilities, archived } = await boardAccess(
      db,
      actor,
      comment.item.boardId,
    );
    if (capabilities.includes('board.members.manage')) {
      if (
        (archived || comment.item.archivedAt) &&
        (await db.file.count({ where: { commentId: id } }))
      )
        throw conflict('Archived comments keep their attachments');
      return;
    }
  }
  const { capabilities } = await boardAccess(
    db,
    actor,
    comment.item.boardId,
    'comment.write',
  );
  if (
    actor.id !== comment.authorId &&
    !capabilities.includes('board.members.manage')
  )
    throw forbidden();
  assertWritable(comment.item.archivedAt);
}

comments.patch('/:commentId', async (req, res) => {
  const id = domainIdSchema.parse(req.params.commentId);
  const row = await mutate(async (db) => {
    await writableComment(db, res.locals.user, id, 'edit');
    return db.comment.update({
      where: { id },
      data: commentBodySchema.parse(req.body),
    });
  });
  send(res, commentSchema, row);
});
// Attachments go with their comment: rows in the same transaction, objects after commit.
export function deleteComment(discard: DiscardObjects) {
  return Router().delete('/:commentId', async (req, res) => {
    const id = domainIdSchema.parse(req.params.commentId);
    const keys = await mutate(async (db) => {
      await writableComment(db, res.locals.user, id, 'delete');
      const files = await db.file.findMany({
        where: { commentId: id },
        select: { key: true },
      });
      await db.file.deleteMany({ where: { commentId: id } });
      await db.comment.delete({ where: { id } });
      return files.map((file) => file.key);
    });
    await discard(keys);
    res.sendStatus(204);
  });
}
