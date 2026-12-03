import type { EmailMessage } from './port.js';

type Content = Omit<EmailMessage, 'to'>;
function escapeHtml(value: string | number) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function passwordResetEmail({
  url,
  expiresInMinutes,
}: {
  url: string;
  expiresInMinutes: number;
}): Content {
  if (!['https:', 'http:'].includes(new URL(url).protocol))
    throw new Error('Expected an HTTP(S) reset URL');
  return {
    tag: 'password-reset',
    subject: 'Reset your password',
    text: `Reset your password: ${url}\nThis link expires in ${expiresInMinutes} minutes.`,
    html: `<p><a href="${escapeHtml(url)}">Reset your password</a></p><p>This link expires in ${escapeHtml(expiresInMinutes)} minutes.</p>`,
  };
}

type OtpInput = { otp: string; expiresInMinutes: number };
function otpEmail(
  tag: Content['tag'],
  subject: string,
  { otp, expiresInMinutes }: OtpInput,
): Content {
  const text = `Your code is ${otp}. It expires in ${expiresInMinutes} minutes.`;
  return { tag, subject, text, html: `<p>${escapeHtml(text)}</p>` };
}
export function verificationOtpEmail(input: OtpInput) {
  return otpEmail('verification-otp', 'Verify your email address', input);
}
export function changeEmailOtpEmail(input: OtpInput) {
  return otpEmail('change-email-otp', 'Confirm your new email address', input);
}
