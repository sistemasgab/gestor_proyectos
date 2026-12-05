import { columnValueSchemas } from '@gab/shared';
import type { Logger } from 'pino';
import type { AccessDb } from '../access/index.js';
import { notificationEmail, type EmailSender } from '../email/index.js';

type Item = { id: string; boardId: string; name: string; createdById: string };
type Board = { workspaceId: string; visibility: 'workspace' | 'private' };
type Event = { type: 'assigned' } | { type: 'commented'; commentId: string };
type Delivery = {
  type: Event['type'];
  to: string;
  boardId: string;
  itemId: string;
  itemName: string;
};

export function notificationDelivery(
  sender: EmailSender,
  webUrl: string | undefined,
  logger: Logger,
) {
  // One process-wide chain: notification emails go out one at a time so a busy
  // item cannot crowd password-reset and verification mail on the transport.
  let queue: Promise<void> = Promise.resolve();
  return (batch: Delivery[]) => {
    // Without the web origin there is no link to send; in-app delivery stands.
    if (!webUrl) {
      if (batch.length)
        logger.warn(
          { tag: 'notification' },
          'Notification email skipped: WEB_URL is not configured',
        );
      return;
    }
    for (const entry of batch) {
      queue = queue.then(async () => {
        try {
          const url = new URL(
            '/boards/' + entry.boardId + '/items/' + entry.itemId,
            webUrl,
          ).href;
          await sender.send({
            to: entry.to,
            ...notificationEmail(entry.type, entry.itemName, url),
          });
        } catch {
          logger.error(
            { tag: 'notification' },
            'Notification email delivery failed',
          );
        }
      });
    }
  };
}
export type ScheduleNotifications = ReturnType<typeof notificationDelivery>;

// Both triggering mutations already checked board, workspace and item writability.
// On these active boards, global admins can view; everyone else needs both
// workspace membership and either workspace visibility or board membership.
// Banned accounts are skipped, matching the session resolver.
async function createNotifications(
  db: AccessDb,
  board: Board,
  item: Item,
  actorId: string,
  candidates: string[],
  event: Event,
): Promise<Delivery[]> {
  const ids = new Set(candidates);
  ids.delete(actorId);
  if (!ids.size) return [];
  const users = await db.user.findMany({
    where: {
      id: { in: [...ids] },
      AND: [{ OR: [{ banned: false }, { banned: null }] }],
      OR: [
        { role: 'admin' },
        {
          workspaceMemberships: { some: { workspaceId: board.workspaceId } },
          ...(board.visibility === 'private'
            ? { boardMemberships: { some: { boardId: item.boardId } } }
            : {}),
        },
      ],
    },
    select: {
      id: true,
      email: true,
      preference: { select: { notificationEmails: true } },
    },
  });
  if (users.length)
    await db.notification.createMany({
      data: users.map((user) => ({
        ...event,
        actorId,
        itemId: item.id,
        recipientId: user.id,
      })),
    });
  return users
    .filter((user) => user.preference?.notificationEmails !== false)
    .map((user) => ({
      type: event.type,
      to: user.email,
      boardId: item.boardId,
      itemId: item.id,
      itemName: item.name,
    }));
}

export function onAssignment(
  db: AccessDb,
  board: Board,
  item: Item,
  actorId: string,
  previous: unknown,
  next: string[],
) {
  const before = new Set(
    previous == null ? [] : columnValueSchemas.people.parse(previous).userIds,
  );
  return createNotifications(
    db,
    board,
    item,
    actorId,
    next.filter((id) => !before.has(id)),
    { type: 'assigned' },
  );
}

export async function onComment(
  db: AccessDb,
  board: Board,
  item: Item,
  actorId: string,
  commentId: string,
) {
  const values = await db.columnValue.findMany({
    where: { itemId: item.id, column: { type: 'people', archivedAt: null } },
    select: { value: true },
  });
  const authors = await db.comment.groupBy({
    by: ['authorId'],
    where: { itemId: item.id },
  });
  return createNotifications(
    db,
    board,
    item,
    actorId,
    [
      item.createdById,
      ...values.flatMap(
        (row) => columnValueSchemas.people.parse(row.value).userIds,
      ),
      ...authors.map((row) => row.authorId),
    ],
    { type: 'commented', commentId },
  );
}
