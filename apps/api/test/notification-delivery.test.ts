import type { Logger } from 'pino';
import { expect, it, vi } from 'vitest';
import { FakeEmailSender } from '../src/email/index.js';
import { notificationDelivery } from '../src/notifications/create.js';

it('skips email with a warning when WEB_URL is not configured', async () => {
  const sender = new FakeEmailSender();
  const logger = { warn: vi.fn(), error: vi.fn() } as unknown as Logger;
  const schedule = notificationDelivery(sender, undefined, logger);
  schedule([
    {
      type: 'assigned',
      to: 'user@test.local',
      boardId: 'b',
      itemId: 'i',
      itemName: 'Task',
    },
  ]);
  await new Promise((resolve) => setImmediate(resolve));
  expect(sender.outbox).toEqual([]);
  expect(logger.error).not.toHaveBeenCalled();
  expect(logger.warn).toHaveBeenCalledWith(
    { tag: 'notification' },
    'Notification email skipped: WEB_URL is not configured',
  );
});
