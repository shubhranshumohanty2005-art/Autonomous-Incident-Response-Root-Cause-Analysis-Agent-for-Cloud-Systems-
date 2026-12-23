import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Role } from '@opspilot/shared';
import type { AppEnv } from '../config/env.js';
import { hashWithPepper } from '../lib/crypto.js';
import { Errors } from '../lib/errors.js';
import type { RedisLike } from '../lib/redis.js';
import type { AuthenticatedContext } from '../types/express.js';

export interface StoredSession {
  userId: string;
  orgId?: string;
  firebaseUid: string;
  email: string;
  name: string;
  role: Role;
  csrfToken: string;
  trustedDevice: boolean;
  refreshFamilyId?: string;
  createdAt: string;
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const name = part.slice(0, eqIndex).trim();
    const rawValue = part.slice(eqIndex + 1).trim();
    if (!name) continue;
    try {
      result[name] = decodeURIComponent(rawValue);
    } catch {
      result[name] = rawValue;
    }
  }
  return result;
}

export async function loadSessionFromToken(
  token: string | undefined,
  env: Pick<AppEnv, 'SESSION_HMAC_SECRET'>,
  redis: RedisLike,
): Promise<AuthenticatedContext | null> {
  if (!token || token.length < 16) return null;
  const sessionHash = hashWithPepper(env.SESSION_HMAC_SECRET, token);
  const raw = await redis.get(`session:${sessionHash}`);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as StoredSession;
    if (!parsed.userId || !parsed.role || !parsed.csrfToken) return null;
    return {
      userId: parsed.userId,
      orgId: parsed.orgId ?? 'org-default',
      firebaseUid: parsed.firebaseUid,
      email: parsed.email,
      name: parsed.name,
      role: parsed.role,
      sessionHash,
      csrfToken: parsed.csrfToken,
      trustedDevice: Boolean(parsed.trustedDevice),
      ...(parsed.refreshFamilyId ? { refreshFamilyId: parsed.refreshFamilyId } : {}),
    };
  } catch {
    return null;
  }
}

export function createRequireAuth(
  env: Pick<AppEnv, 'COOKIE_NAME' | 'SESSION_HMAC_SECRET'>,
  redis: RedisLike,
): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const token =
      typeof req.cookies?.[env.COOKIE_NAME] === 'string'
        ? (req.cookies[env.COOKIE_NAME] as string)
        : undefined;
    const auth = await loadSessionFromToken(token, env, redis);
    if (!auth) {
      next(Errors.unauthorized('Authentication required', 'AUTH_REQUIRED'));
      return;
    }
    req.auth = auth;
    next();
  };
}

export function requireRole(...allowedRoles: Role[]): RequestHandler {
  const roleSet = new Set<Role>(allowedRoles);
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(Errors.unauthorized('Authentication required', 'AUTH_REQUIRED'));
      return;
    }
    if (!roleSet.has(req.auth.role)) {
      next(
        Errors.forbidden(
          `Role "${req.auth.role}" is not permitted to perform this action`,
          'INSUFFICIENT_ROLE',
        ),
      );
      return;
    }
    next();
  };
}
