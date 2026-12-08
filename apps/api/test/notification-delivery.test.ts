import type { Logger } from 'pino';
import { expect, it, vi } from 'vitest';
import { FakeEmailSender, type EmailSender } from '../src/email/index.js';
import { notificationDelivery } from '../src/notifications/create.js';

it('skips email with a warning when WEB_URL is not configured', async () => {
  const sender = new FakeEmailSender();
  const logger = { warn: vi.fn(), error: vi.fn() } as unknown as Logger;
  const schedule = notificationDelivery(sender, undefined, logger);
  schedule([
    {
      type: 'assigned',
      recipientId: 'user@test.local',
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

it('sends notification emails one at a time', async () => {
  let active = 0;
  let peak = 0;
  const sent: string[] = [];
  const sender: EmailSender = {
    async send(message) {
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      sent.push(message.to);
      active--;
      return { id: message.to };
    },
  };
  const logger = { warn: vi.fn(), error: vi.fn() } as unknown as Logger;
  const schedule = notificationDelivery(
    sender,
    'http://127.0.0.1:5173',
    logger,
    // The recipient id doubles as the address; every recipient stays eligible.
    async ({ recipientId }) => recipientId,
  );
  const entry = (recipientId: string) => ({
    type: 'assigned' as const,
    recipientId,
    boardId: 'b',
    itemId: 'i',
    itemName: 'Task',
  });
  schedule([entry('a@test.local'), entry('b@test.local')]);
  schedule([entry('c@test.local')]);
  await vi.waitFor(() => expect(sent).toHaveLength(3));
  expect(sent).toEqual(['a@test.local', 'b@test.local', 'c@test.local']);
  expect(peak).toBe(1);
  expect(logger.error).not.toHaveBeenCalled();
});
