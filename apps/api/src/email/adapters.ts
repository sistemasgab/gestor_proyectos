import nodemailer from 'nodemailer';
import { Resend } from 'resend';
import { EmailDeliveryError, type EmailMessage } from './port.js';

type Outgoing = Omit<EmailMessage, 'tag'> & { from: string };
export function resendDelivery(key: string) {
  const client = new Resend(key);
  return async (message: Outgoing) => {
    const { data, error } = await client.emails.send(message);
    if (error) throw new EmailDeliveryError(error.name);
    return { id: data.id };
  };
}

export function smtpDelivery(host: string, port: number) {
  const client = nodemailer.createTransport({
    host,
    port,
    secure: false,
    ignoreTLS: true,
  });
  return async (message: Outgoing) => {
    const { messageId } = await client.sendMail(message);
    return { id: messageId };
  };
}
