import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { z } from 'zod';
import { Errors } from '../lib/errors.js';

export interface ValidateSchemas<
  TBody extends z.ZodType = z.ZodType,
  TQuery extends z.ZodType = z.ZodType,
  TParams extends z.ZodType = z.ZodType,
> {
  body?: TBody;
  query?: TQuery;
  params?: TParams;
}

export function validateRequest<
  TBody extends z.ZodType = z.ZodType,
  TQuery extends z.ZodType = z.ZodType,
  TParams extends z.ZodType = z.ZodType,
>(schemas: ValidateSchemas<TBody, TQuery, TParams>): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const issues: Record<string, unknown> = {};

    if (schemas.params) {
      const result = schemas.params.safeParse(req.params);
      if (!result.success) {
        issues['params'] = result.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        }));
      } else {
        req.validatedParams = result.data;
      }
    }

    if (schemas.query) {
      const result = schemas.query.safeParse(req.query);
      if (!result.success) {
        issues['query'] = result.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        }));
      } else {
        req.validatedQuery = result.data;
      }
    }

    if (schemas.body) {
      const result = schemas.body.safeParse(req.body ?? {});
      if (!result.success) {
        issues['body'] = result.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        }));
      } else {
        req.validatedBody = result.data;
        req.body = result.data;
      }
    }

    if (Object.keys(issues).length > 0) {
      next(Errors.badRequest('Request validation failed', 'VALIDATION_ERROR', issues));
      return;
    }

    next();
  };
}
