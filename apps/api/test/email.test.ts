import { expect, it, vi } from 'vitest';
import { readEnv } from '../src/env.js';
import { createLogger } from '../src/logging.js';
import {
  createEmailSender,
  EmailDeliveryError,
  FakeEmailSender,
  passwordResetEmail,
  verificationOtpEmail,
  changeEmailOtpEmail,
} from '../src/email/index.js';

const { apiSend, smtpSend, transport } = vi.hoisted(() => {
  const smtpSend = vi.fn();
  return {
    apiSend: vi.fn(),
    smtpSend,
    transport: vi.fn(() => ({ sendMail: smtpSend })),
  };
});
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: apiSend };
  },
}));
vi.mock('nodemailer', () => ({ default: { createTransport: transport } }));

const to = 'private-user@example.org';
const otp = 'secret-otp';
const url = 'https://app.example/reset?token=secret-token&next=home';
const message = { to, ...verificationOtpEmail({ otp, expiresInMinutes: 5 }) };
const reset = { to, ...passwordResetEmail({ url, expiresInMinutes: 15 }) };

function fixture(source: NodeJS.ProcessEnv) {
  const env = readEnv(source);
  let logs = '';
  const logger = createLogger(env, {
    write(line) {
      logs += line;
    },
  });
  return { sender: createEmailSender(env, logger), logs: () => logs };
}
it('requires an explicit transport to construct a sender', () => {
  expect(() => fixture({})).toThrow('EMAIL_TRANSPORT');
});
it('sends through Resend and treats a resolved SDK error as a delivery failure', async () => {
  const { sender, logs } = fixture({
    EMAIL_TRANSPORT: 'resend',
    RESEND_API_KEY: 'mock',
  });
  apiSend
    .mockResolvedValueOnce({ data: { id: 'id-42' }, error: null })
    .mockResolvedValueOnce({
      data: null,
      error: { name: 'validation_error', message: [to, otp, url].join(' ') },
    });
  await expect(sender.send(message)).resolves.toEqual({ id: 'id-42' });
  expect(apiSend).toHaveBeenCalledWith(
    {
      from: 'no-reply@agricolagab.com',
      to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    },
    { signal: expect.any(AbortSignal) },
  );
  await expect(sender.send(reset)).rejects.toBeInstanceOf(EmailDeliveryError);
  const records = logs()
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  expect(records).toMatchObject([
    {
      tag: message.tag,
      messageId: 'id-42',
      recipientDomain: 'example.org',
      durationMs: expect.any(Number),
    },
    {
      tag: reset.tag,
      errorCode: 'validation_error',
      recipientDomain: 'example.org',
      durationMs: expect.any(Number),
    },
  ]);
  for (const secret of [
    otp,
    url,
    'secret-token',
    to,
    message.subject,
    reset.subject,
  ])
    expect(logs()).not.toContain(secret);
});
it('uses the configured Mailpit endpoint and sender, without TLS or auth', async () => {
  const { sender, logs } = fixture({
    NODE_ENV: 'test',
    EMAIL_TRANSPORT: 'smtp',
    SMTP_HOST: 'mailpit',
    SMTP_PORT: '1025',
    EMAIL_FROM: 'dev@example.org',
  });
  smtpSend
    .mockResolvedValueOnce({ messageId: 'smtp-42' })
    .mockRejectedValueOnce(
      Object.assign(new Error(url), { code: 'ECONNECTION' }),
    );
  expect(transport).toHaveBeenCalledWith({
    host: 'mailpit',
    port: 1025,
    secure: false,
    ignoreTLS: true,
    connectionTimeout: expect.any(Number),
    greetingTimeout: expect.any(Number),
    socketTimeout: expect.any(Number),
  });
  await expect(sender.send(reset)).resolves.toEqual({ id: 'smtp-42' });
  expect(smtpSend).toHaveBeenCalledWith({
    from: 'dev@example.org',
    to,
    subject: reset.subject,
    html: reset.html,
    text: reset.text,
  });
  await expect(sender.send(message)).rejects.toBeInstanceOf(EmailDeliveryError);
  expect(logs()).toContain('ECONNECTION');
  for (const secret of [otp, url, to, message.subject, reset.subject])
    expect(logs()).not.toContain(secret);
});
it.each([verificationOtpEmail, changeEmailOtpEmail])(
  'escapes the OTP in HTML only',
  (template) => {
    const email = template({ otp: '<a&"b', expiresInMinutes: 7 });
    expect(email.html).toContain('&lt;a&amp;&quot;b');
    expect(email.text).toContain('<a&"b');
    expect(email.text).toContain('7');
    expect(email.html).toContain('7');
  },
);
it('escapes the reset URL in the HTML link but not in plain text', () => {
  expect(reset.html).toContain('href="' + url.replace('&', '&amp;') + '"');
  expect(reset.text).toContain(url);
  expect(reset.subject).toBe('Restablezca su contraseña');
});
it('records undelivered test messages in the fake outbox', async () => {
  const fake = new FakeEmailSender();
  await expect(fake.send(reset)).resolves.toEqual({ id: expect.any(String) });
  expect(fake.outbox).toEqual([reset]);
});
it('rejects invalid recipients without calling transport or logging raw input', async () => {
  const { sender, logs } = fixture({
    EMAIL_TRANSPORT: 'smtp',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1025',
  });
  smtpSend.mockClear();
  const invalid = 'invalid recipient';
  await expect(sender.send({ ...message, to: invalid })).rejects.toMatchObject({
    code: 'invalid_recipient',
  });
  expect(smtpSend).not.toHaveBeenCalled();
  expect(logs()).not.toContain(invalid);
});
it.each(['javascript:alert(1)', 'not a URL'])(
  'rejects unsafe reset URL',
  (url) => {
    expect(() => passwordResetEmail({ url, expiresInMinutes: 60 })).toThrow();
  },
);
