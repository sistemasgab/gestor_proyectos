import { randomUUID } from 'node:crypto';
import { pino, type DestinationStream, type Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import type { Request, Response } from 'express';
import type { Env } from './env.js';

const sensitive =
  /^(authorization|cookie|set-cookie|password|token|otp|code)$/i;
export function createLogger(env: Env, destination?: DestinationStream) {
  return pino(
    {
      level: env.LOG_LEVEL,
      transport:
        env.NODE_ENV === 'development' && !destination
          ? { target: 'pino-pretty' }
          : undefined,
      // The serialized record includes child bindings and arbitrary nesting.
      hooks: {
        streamWrite(line) {
          if (
            !/"(?:authorization|cookie|set-cookie|password|token|otp|code)":/i.test(
              line,
            )
          )
            return line;
          return (
            JSON.stringify(JSON.parse(line), (key, value) =>
              sensitive.test(key) ? '[Redacted]' : value,
            ) + '\n'
          );
        },
      },
    },
    destination,
  );
}
export function requestLogger(logger: Logger) {
  return pinoHttp<Request, Response>({
    logger,
    wrapSerializers: false,
    genReqId(req, res) {
      const id = req.get('x-request-id') || randomUUID();
      res.setHeader('x-request-id', id);
      return id;
    },
    // Never serialize raw URLs, headers, or bodies: even a path may contain a reset token.
    serializers: {
      req: (req: Request) => ({ method: req.method, requestId: req.id }),
      res: (res: Response) => ({
        statusCode: res.statusCode,
        route: res.req.route?.path ?? '<unmatched>',
        userId: res.locals.user?.id,
      }),
      err: () => undefined,
    },
  });
}
