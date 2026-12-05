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
    subject: 'Restablezca su contraseña',
    text: `Restablezca su contraseña: ${url}\nEl enlace vence en ${expiresInMinutes} minutos.`,
    html: `<p><a href="${escapeHtml(url)}">Restablezca su contraseña</a></p><p>El enlace vence en ${escapeHtml(expiresInMinutes)} minutos.</p>`,
  };
}

type OtpInput = { otp: string; expiresInMinutes: number };
function otpEmail(
  tag: Content['tag'],
  subject: string,
  { otp, expiresInMinutes }: OtpInput,
): Content {
  const text = `Su código es ${otp}. Vence en ${expiresInMinutes} minutos.`;
  return { tag, subject, text, html: `<p>${escapeHtml(text)}</p>` };
}
export function verificationOtpEmail(input: OtpInput) {
  return otpEmail('verification-otp', 'Verifique su correo electrónico', input);
}
export function changeEmailOtpEmail(input: OtpInput) {
  return otpEmail(
    'change-email-otp',
    'Confirme su nuevo correo electrónico',
    input,
  );
}

export function notificationEmail(
  type: 'assigned' | 'commented',
  itemName: string,
  url: string,
): Content {
  const subject =
    type === 'assigned'
      ? 'Se le asignó una tarea'
      : 'Nuevo comentario en una tarea';
  return {
    tag: 'notification',
    subject,
    text: `${subject}: ${itemName}\nConsulte la tarea: ${url}`,
    html: `<p>${subject}: ${escapeHtml(itemName)}</p><p><a href="${escapeHtml(url)}">Consulte la tarea</a></p>`,
  };
}
