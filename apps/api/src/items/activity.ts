import { type ItemEvent } from '@gab/shared';
import type { AccessDb } from '../access/index.js';

export async function logActivity(
  db: AccessDb,
  itemId: string,
  actorId: string,
  event: ItemEvent,
) {
  await db.activityLog.create({
    data: {
      entityType: 'item',
      entityId: itemId,
      actorId,
      action: event.action,
      metadata: event.metadata ?? undefined,
    },
  });
}
