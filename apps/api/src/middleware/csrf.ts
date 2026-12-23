import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { AppEnv } from '../config/env.js';
import { safeEqualHexOrString } from '../lib/crypto.js';
import { Errors } from '../lib/errors.js';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Enforces CSRF protection via double-submit cookie + server-side session token match
 * on state-changing cookie-authenticated requests.
 * Requests without a session cookie (e.g. machine API key / webhook HMAC routes) skip this check.
 */
export function createCsrfMiddleware(
  env: Pick<AppEnv, 'COOKIE_NAME' | 'CSRF_COOKIE_NAME'>,
): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    // Machine-to-machine auth routes (API key / webhook HMAC) are not browser cookie sessions
    if (req.ingestAuthMethod || !req.auth) {
      next();
      return;
    }

    const headerToken = req.header('x-csrf-token');
    const cookieToken =
      typeof req.cookies?.[env.CSRF_COOKIE_NAME] === 'string'
        ? (req.cookies[env.CSRF_COOKIE_NAME] as string)
        : undefined;

    if (!headerToken) {
      next(Errors.forbidden('Missing X-CSRF-Token header', 'CSRF_TOKEN_MISSING'));
      return;
    }

    // Must match the CSRF token bound to the server-side Redis session
    if (!safeEqualHexOrString(headerToken, req.auth.csrfToken)) {
      next(Errors.forbidden('Invalid X-CSRF-Token header', 'CSRF_TOKEN_INVALID'));
      return;
    }

    // If double-submit cookie is also present, enforce it matches too
    if (cookieToken && !safeEqualHexOrString(headerToken, cookieToken)) {
      next(Errors.forbidden('CSRF token mismatch with cookie', 'CSRF_TOKEN_MISMATCH'));
      return;
    }

    next();
  };
}
