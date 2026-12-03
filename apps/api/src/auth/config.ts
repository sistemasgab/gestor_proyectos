import type { getPrismaClient } from '@gab/db';
import { accountRoleSchema, MIN_PASSWORD_LENGTH } from '@gab/shared';
import { prismaAdapter } from '@better-auth/prisma-adapter';
import { betterAuth } from 'better-auth';
import {
  APIError,
  createAuthEndpoint,
  createAuthMiddleware,
  freshSessionMiddleware as requireFreshSession,
} from 'better-auth/api';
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
import { diagnosticFields } from '../logging.js';
import type { Env } from '../env.js';

const RESET_EMAIL_LIFETIME_SECONDS = 3600;
const OTP_LIFETIME_SECONDS = 300;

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
  const pending = new Set<Promise<unknown>>();
  function deliver(message: EmailMessage) {
    const task = sender
      .send(message)
      .catch((error) =>
        logger.error(
          { tag: message.tag, ...diagnosticFields(error) },
          'Auth email delivery failed',
        ),
      );
    pending.add(task);
    void task.finally(() => pending.delete(task));
  }
  const rule = { window: 60, max: env.AUTH_RATE_LIMIT_MAX };
  const auth = betterAuth({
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
    session: {
      freshAge: env.AUTH_FRESH_AGE_SECONDS,
      cookieCache: { enabled: false },
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      requireEmailVerification: false,
      resetPasswordTokenExpiresIn: RESET_EMAIL_LIFETIME_SECONDS,
      revokeSessionsOnPasswordReset: true,
      async sendResetPassword({ user, token }) {
        const url = new URL('/reset-password', WEB_URL);
        url.searchParams.set('token', token);
        deliver({
          to: user.email,
          ...passwordResetEmail({
            url: url.href,
            expiresInMinutes: RESET_EMAIL_LIFETIME_SECONDS / 60,
          }),
        });
      },
    },
    plugins: [
      {
        id: 'fresh-session',
        endpoints: {
          // Pathless: only the server API can invoke this session lookup.
          getFreshUser: createAuthEndpoint(
            {
              method: 'GET',
              requireHeaders: true,
              use: [requireFreshSession],
            },
            async (ctx) => ctx.context.session.user,
          ),
        },
      },
      admin({
        defaultRole: 'member',
        adminRoles: ['admin'],
        roles: { member: userAc, admin: adminAc },
      }),
      emailOTP({
        disableSignUp: true,
        otpLength: 6,
        expiresIn: OTP_LIFETIME_SECONDS,
        allowedAttempts: 5,
        storeOTP: 'hashed',
        changeEmail: { enabled: true },
        async sendVerificationOTP({ email, otp, type }) {
          const template =
            type === 'change-email'
              ? changeEmailOtpEmail
              : verificationOtpEmail;
          deliver({
            to: email,
            ...template({ otp, expiresInMinutes: OTP_LIFETIME_SECONDS / 60 }),
          });
        },
      }),
    ],
    disabledPaths: [
      // Preserve attribution: ban accounts instead of deleting them.
      '/admin/remove-user',
      // Disallow arbitrary account field and identity changes.
      '/admin/update-user',
      // Only the account owner chooses the password.
      '/admin/set-user-password',
      // Administrators must act under their own identity.
      '/admin/impersonate-user',
      // OTP is for verification, not passwordless sign-in.
      '/sign-in/email-otp',
      // Passwords are recovered with single-use links, not codes.
      '/email-otp/request-password-reset',
      // Block the legacy alias for OTP recovery too.
      '/forget-password/email-otp',
      // Do not allow redemption through the disabled OTP recovery channel.
      '/email-otp/reset-password',
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // Both OTP endpoints check session validity, not sign-in age, by default.
        if (
          ctx.path === '/email-otp/request-email-change' ||
          ctx.path === '/email-otp/change-email'
        )
          await requireFreshSession(ctx);

        if (
          ctx.path === '/admin/set-role' &&
          !accountRoleSchema.safeParse(ctx.body.role).success
        )
          throw new APIError('BAD_REQUEST', {
            message: 'Choose one account role.',
          });
        // HTTP callers (request or forwarded headers) can only provision by name/email.
        // Trusted headerless server calls may also provision credentials and roles.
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
  return Object.assign(auth, { drainEmail: () => Promise.allSettled(pending) });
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

export function freshSessionResolver(auth: Auth): SessionResolver {
  return async (req) => {
    try {
      const user = await auth.api.getFreshUser({
        headers: fromNodeHeaders(req.headers),
      });
      return user.banned ? null : parseSessionUser(user);
    } catch (error) {
      if (error instanceof APIError && error.statusCode === 401) return null;
      throw error;
    }
  };
}
