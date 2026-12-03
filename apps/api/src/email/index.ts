import type { Logger } from 'pino';
import { z } from 'zod';
import type { Env } from '../env.js';
import { resendDelivery, smtpDelivery } from './adapters.js';
import { EmailDeliveryError, type EmailSender } from './port.js';

export * from './port.js';
export * from './templates.js';

function deliveryFor(env: Env) {
  switch (env.EMAIL_TRANSPORT) {
    case 'resend':
      return resendDelivery(env.RESEND_API_KEY);
    case 'smtp':
      return smtpDelivery(env.SMTP_HOST, env.SMTP_PORT);
    default:
      throw new Error('EMAIL_TRANSPORT is required to send email');
  }
}

function normalizeFailure(error: unknown): EmailDeliveryError {
  if (error instanceof EmailDeliveryError) return error;
  if (
    error instanceof Error &&
    'code' in error &&
    typeof error.code === 'string' &&
    /^E[A-Z]{2,24}$/.test(error.code)
  ) {
    return new EmailDeliveryError(error.code);
  }
  return new EmailDeliveryError('delivery_failed');
}

export function createEmailSender(env: Env, logger: Logger): EmailSender {
  const deliver = deliveryFor(env);
  return {
    async send({ to, tag, subject, text, html }) {
      const start = performance.now();
      // Accept one bare address; never log unvalidated recipient input.
      const valid = z.email().safeParse(to).success;
      const fields = {
        tag,
        recipientDomain: valid
          ? to.slice(to.lastIndexOf('@') + 1).toLowerCase()
          : undefined,
      };
      try {
        if (!valid) throw new EmailDeliveryError('invalid_recipient');
        const result = await deliver({
          from: env.EMAIL_FROM,
          to,
          subject,
          text,
          html,
        });
        logger.info(
          {
            ...fields,
            messageId: result.id,
            durationMs: performance.now() - start,
          },
          'Email sent',
        );
        return result;
      } catch (error) {
        const failure = normalizeFailure(error);
        logger.error(
          {
            ...fields,
            errorCode: failure.code,
            durationMs: performance.now() - start,
          },
          'Email delivery failed',
        );
        throw failure;
      }
    },
  };
}
