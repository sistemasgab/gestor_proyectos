import { randomUUID } from 'node:crypto';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  tag:
    'password-reset' | 'verification-otp' | 'change-email-otp' | 'notification';
}

export interface EmailSender {
  send(message: EmailMessage): Promise<{ id: string }>;
}

export class EmailDeliveryError extends Error {
  override readonly name = 'EmailDeliveryError';
  constructor(readonly code: string) {
    super('Email delivery failed');
  }
}

export class FakeEmailSender implements EmailSender {
  readonly outbox: EmailMessage[] = [];
  async send(message: EmailMessage) {
    this.outbox.push({ ...message });
    return { id: randomUUID() };
  }
}
