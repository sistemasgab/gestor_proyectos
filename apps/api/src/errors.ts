import type { ApiError, ErrorCode } from '@gab/shared';
import type { ErrorRequestHandler } from 'express';
import { APIError } from 'better-auth/api';
import { ZodError } from 'zod';

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly status: number,
    message: string,
    readonly details?: ApiError['details'],
  ) {
    super(message);
  }
}
function classify(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof ZodError)
    return new AppError(
      'VALIDATION_ERROR',
      400,
      'Validation failed',
      error.issues.map(({ path, code, message }) => ({
        path: path.map(String),
        code,
        message,
      })),
    );
  if (error && typeof error === 'object' && 'type' in error) {
    if (
      'status' in error &&
      typeof error.status === 'number' &&
      Number.isInteger(error.status) &&
      error.status >= 400 &&
      error.status < 500 &&
      typeof error.type === 'string'
    )
      return new AppError(
        'VALIDATION_ERROR',
        error.status,
        'Invalid request body',
      );
  }
  return new AppError('INTERNAL_ERROR', 500, 'Internal server error');
}
export function errorHandler(
  report?: (error: unknown) => void,
): ErrorRequestHandler {
  return (error: unknown, req, res, next) => {
    if (
      error instanceof APIError &&
      error.statusCode === 403 &&
      error.body?.code === 'SESSION_NOT_FRESH'
    ) {
      if (res.headersSent) return next(error);
      return res.status(403).json({
        code: error.body.code,
        message: 'A recent sign-in is required',
      });
    }
    const { code, status, message, details } = classify(error);
    if (status >= 500) {
      req.log.error({ err: error }, 'Request failed');
      report?.(error);
    }
    if (res.headersSent) return next(error);
    res.status(status).json({ code, message, details } satisfies ApiError);
  };
}
