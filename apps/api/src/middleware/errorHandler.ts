import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import type { Logger } from 'pino';
import { ZodError } from 'zod';
import { AppError, Errors } from '../lib/errors.js';

export function notFoundHandler(req: Request, res: Response): void {
  const err = Errors.notFound(`No route matches ${req.method} ${req.path}`, 'ROUTE_NOT_FOUND');
  res.status(err.statusCode).json(err.toEnvelope(req.requestId ?? 'unknown'));
}

export function createErrorHandler(logger: Logger) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const requestId = req.requestId ?? 'unknown';

    if (err instanceof AppError) {
      if (err.statusCode >= 500) {
        logger.error({ err, requestId, path: req.path }, 'AppError');
      }
      res.status(err.statusCode).json(err.toEnvelope(requestId));
      return;
    }

    if (err instanceof ZodError) {
      const appErr = Errors.badRequest('Validation failed', 'VALIDATION_ERROR', {
        issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
      res.status(appErr.statusCode).json(appErr.toEnvelope(requestId));
      return;
    }

    if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
      const appErr = Errors.badRequest('Malformed JSON payload', 'INVALID_JSON');
      res.status(appErr.statusCode).json(appErr.toEnvelope(requestId));
      return;
    }

    if (err instanceof mongoose.Error.CastError) {
      const appErr = Errors.badRequest(`Invalid identifier for field "${err.path}"`, 'INVALID_ID');
      res.status(appErr.statusCode).json(appErr.toEnvelope(requestId));
      return;
    }

    if (err instanceof mongoose.Error.ValidationError) {
      const appErr = Errors.badRequest('Database validation failed', 'DB_VALIDATION_ERROR', {
        fields: Object.keys(err.errors),
      });
      res.status(appErr.statusCode).json(appErr.toEnvelope(requestId));
      return;
    }

    if (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code?: number }).code === 11000
    ) {
      const appErr = Errors.conflict('Resource already exists', 'DUPLICATE_KEY');
      res.status(appErr.statusCode).json(appErr.toEnvelope(requestId));
      return;
    }

    if (
      err instanceof Error &&
      err.message.toLowerCase().includes('append-only')
    ) {
      const appErr = Errors.forbidden(err.message, 'AUDIT_LOG_IMMUTABLE');
      res.status(appErr.statusCode).json(appErr.toEnvelope(requestId));
      return;
    }

    logger.error({ err, requestId, path: req.path }, 'Unhandled server error');
    const internal = Errors.internal();
    res.status(internal.statusCode).json(internal.toEnvelope(requestId));
  };
}
