import nodemailer from 'nodemailer';
import { Resend } from 'resend';
import { EmailDeliveryError, type EmailMessage } from './port.js';

const DELIVERY_TIMEOUT_MS = 10_000;
type Outgoing = Omit<EmailMessage, 'tag'> & { from: string };
export function resendDelivery(key: string) {
  const client = new Resend(key);
  return async (message: Outgoing) => {
    const { data, error } = await client.emails.send(message, {
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });
    if (error) throw new EmailDeliveryError(error.name);
    return { id: data.id };
  };
}

export function smtpDelivery(host: string, port: number) {
  const client = nodemailer.createTransport({
    host,
    port,
    secure: false,
    connectionTimeout: DELIVERY_TIMEOUT_MS,
    greetingTimeout: DELIVERY_TIMEOUT_MS,
    socketTimeout: DELIVERY_TIMEOUT_MS,
    ignoreTLS: true,
  });
  return async (message: Outgoing) => {
    const { messageId } = await client.sendMail(message);
    return { id: messageId };
  };
}
