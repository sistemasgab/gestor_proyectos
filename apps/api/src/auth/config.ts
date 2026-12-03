import type { getPrismaClient } from '@gab/db';
import { accountRoleSchema, MIN_PASSWORD_LENGTH } from '@gab/shared';
import { prismaAdapter } from '@better-auth/prisma-adapter';
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { fromNodeHeaders } from 'better-auth/node';
import { admin, emailOTP } from 'better-auth/plugins';
import { adminAc, userAc } from 'better-auth/plugins/admin/access';
import type { Logger } from 'pino';
import { type SessionResolver, parseSessionUser } from '../auth.js';
import {
  changeEmailOtpEmail,
  passwordResetEmail,
  verificationOtpEmail,
  type EmailMessage,
  type EmailSender,
} from '../email/index.js';
import type { Env } from '../env.js';

export function createAuth(
  env: Env,
  db: ReturnType<typeof getPrismaClient>,
  sender: EmailSender,
  logger: Logger,
) {
  const { WEB_URL, BETTER_AUTH_URL, BETTER_AUTH_SECRET } = env;
  if (!WEB_URL || !BETTER_AUTH_URL || !BETTER_AUTH_SECRET)
    throw Error(
      'WEB_URL, BETTER_AUTH_URL and BETTER_AUTH_SECRET are required for auth',
    );
  function deliver(message: EmailMessage) {
    void sender
      .send(message)
      .catch(() =>
        logger.error({ tag: message.tag }, 'Auth email delivery failed'),
      );
  }
  const rule = { window: 60, max: env.AUTH_RATE_LIMIT_MAX };
  return betterAuth({
    database: prismaAdapter(db, { provider: 'postgresql', transaction: true }),
    baseURL: BETTER_AUTH_URL,
    secret: BETTER_AUTH_SECRET,
    trustedOrigins: env.TRUSTED_ORIGINS,
    advanced: {
      useSecureCookies: env.NODE_ENV === 'production',
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: 'lax',
        secure: env.NODE_ENV === 'production',
      },
      ipAddress: { ipAddressHeaders: ['x-gab-client-ip'] },
    },
    session: { cookieCache: { enabled: false } },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      requireEmailVerification: false,
      resetPasswordTokenExpiresIn: 3600,
      revokeSessionsOnPasswordReset: true,
      async sendResetPassword({ user, token }) {
        const url = new URL('/reset-password', WEB_URL);
        url.searchParams.set('token', token);
        deliver({
          to: user.email,
          ...passwordResetEmail({ url: url.href, expiresInMinutes: 60 }),
        });
      },
    },
    plugins: [
      admin({
        defaultRole: 'member',
        adminRoles: ['admin'],
        roles: { member: userAc, admin: adminAc },
      }),
      emailOTP({
        disableSignUp: true,
        otpLength: 6,
        expiresIn: 300,
        allowedAttempts: 5,
        storeOTP: 'hashed',
        changeEmail: { enabled: true },
        async sendVerificationOTP({ email, otp, type }) {
          const template =
            type === 'change-email'
              ? changeEmailOtpEmail
              : verificationOtpEmail;
          deliver({ to: email, ...template({ otp, expiresInMinutes: 5 }) });
        },
      }),
    ],
    disabledPaths: [
      '/admin/remove-user',
      '/admin/update-user',
      '/admin/set-user-password',
      '/admin/impersonate-user',
      '/sign-in/email-otp',
      '/email-otp/request-password-reset',
      '/forget-password/email-otp',
      '/email-otp/reset-password',
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (
          ctx.path === '/admin/set-role' &&
          !accountRoleSchema.safeParse(ctx.body.role).success
        )
          throw new APIError('BAD_REQUEST', {
            message: 'Choose one account role.',
          });
        if (
          ctx.path === '/admin/create-user' &&
          (ctx.request || ctx.headers) &&
          Object.keys(ctx.body).some((k) => !['email', 'name'].includes(k))
        )
          throw new APIError('BAD_REQUEST', {
            message: 'Provide only name and email.',
          });
        if (
          ctx.path === '/email-otp/send-verification-otp' &&
          ctx.body.type !== 'email-verification'
        )
          throw new APIError('BAD_REQUEST', {
            message: 'Unsupported verification purpose.',
          });
      }),
    },
    rateLimit: {
      enabled: true,
      storage: 'database',
      window: 60,
      max: 100,
      customRules: {
        '/sign-in/email': rule,
        '/request-password-reset': rule,
        '/email-otp/*': rule,
      },
    },
  });
}
export type Auth = ReturnType<typeof createAuth>;
export function sessionResolver(auth: Auth): SessionResolver {
  return async (req) => {
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });
    return !session || session.user.banned
      ? null
      : parseSessionUser(session.user);
  };
}
