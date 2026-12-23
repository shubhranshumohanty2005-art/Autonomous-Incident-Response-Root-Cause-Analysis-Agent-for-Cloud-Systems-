import type { ApiError } from '@opspilot/shared';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }

  public toEnvelope(requestId: string): ApiError {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details ? { details: this.details } : {}),
        requestId,
      },
    };
  }
}

export const Errors = {
  badRequest: (message: string, code = 'BAD_REQUEST', details?: Record<string, unknown>) =>
    new AppError(400, code, message, details),
  unauthorized: (message = 'Authentication required', code = 'UNAUTHORIZED') =>
    new AppError(401, code, message),
  forbidden: (message = 'Insufficient permissions', code = 'FORBIDDEN') =>
    new AppError(403, code, message),
  notFound: (message = 'Resource not found', code = 'NOT_FOUND') =>
    new AppError(404, code, message),
  conflict: (message: string, code = 'CONFLICT', details?: Record<string, unknown>) =>
    new AppError(409, code, message, details),
  tooManyRequests: (
    message = 'Too many requests',
    code = 'RATE_LIMITED',
    details?: Record<string, unknown>,
  ) => new AppError(429, code, message, details),
  badGateway: (message = 'Upstream service unavailable', code = 'UPSTREAM_UNAVAILABLE') =>
    new AppError(502, code, message),
  internal: (message = 'Internal server error', code = 'INTERNAL_ERROR') =>
    new AppError(500, code, message),
};
