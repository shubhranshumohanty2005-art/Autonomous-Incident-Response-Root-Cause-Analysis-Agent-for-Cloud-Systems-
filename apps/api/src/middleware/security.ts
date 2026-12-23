import cors from 'cors';
import helmet from 'helmet';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { AppEnv } from '../config/env.js';
import { Errors } from '../lib/errors.js';

export function createHelmetMiddleware(): RequestHandler {
  return helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        fontSrc: ["'self'", 'https:', 'data:'],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        imgSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", 'https:', "'unsafe-inline'"],
      },
    },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    referrerPolicy: { policy: 'no-referrer' },
  });
}

export function createCorsMiddleware(env: Pick<AppEnv, 'CORS_ORIGINS'>): RequestHandler {
  const allowed = new Set(env.CORS_ORIGINS);
  return cors({
    origin: (origin, callback) => {
      // Allow non-browser server-to-server requests (webhooks, health probes, Supertest)
      if (!origin) {
        callback(null, true);
        return;
      }
      if (allowed.has(origin)) {
        callback(null, true);
        return;
      }
      callback(Errors.forbidden(`CORS origin not allowed: ${origin}`, 'CORS_FORBIDDEN'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-CSRF-Token',
      'X-Request-Id',
      'X-API-Key',
      'X-OpsPilot-Signature',
      'X-OpsPilot-Timestamp',
      'Idempotency-Key',
    ],
    exposedHeaders: ['X-Request-Id'],
    maxAge: 600,
  });
}

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Recursively removes MongoDB operator keys (`$...`), dot-notation keys (`a.b`),
 * and prototype-pollution keys from plain objects and arrays.
 */
export function stripMongoOperators<T>(value: T): { value: T; strippedCount: number } {
  let strippedCount = 0;

  function sanitize(node: unknown): unknown {
    if (Array.isArray(node)) {
      return node.map((item) => sanitize(item));
    }
    if (node !== null && typeof node === 'object' && !(node instanceof Date) && !Buffer.isBuffer(node)) {
      const result: Record<string, unknown> = {};
      for (const [key, entryValue] of Object.entries(node as Record<string, unknown>)) {
        if (key.startsWith('$') || key.includes('.') || DANGEROUS_KEYS.has(key)) {
          strippedCount += 1;
          continue;
        }
        result[key] = sanitize(entryValue);
      }
      return result;
    }
    return node;
  }

  return { value: sanitize(value) as T, strippedCount };
}

/**
 * Middleware neutralizing NoSQL operator injection across req.body, req.query, and req.params.
 * Express 5 exposes req.query as a read-only getter, so we sanitize it via defineProperty when needed.
 */
export function sanitizeNoSqlMiddleware(req: Request, _res: Response, next: NextFunction): void {
  if (req.body && typeof req.body === 'object') {
    const cleaned = stripMongoOperators(req.body);
    req.body = cleaned.value;
    req.sanitizedRemovedKeys = (req.sanitizedRemovedKeys ?? 0) + cleaned.strippedCount;
  }
  if (req.params && typeof req.params === 'object') {
    const cleaned = stripMongoOperators(req.params);
    req.params = cleaned.value;
    req.sanitizedRemovedKeys = (req.sanitizedRemovedKeys ?? 0) + cleaned.strippedCount;
  }
  if (req.query && typeof req.query === 'object') {
    const cleaned = stripMongoOperators(req.query);
    if (cleaned.strippedCount > 0) {
      Object.defineProperty(req, 'query', {
        value: cleaned.value,
        configurable: true,
        enumerable: true,
        writable: true,
      });
      req.sanitizedRemovedKeys = (req.sanitizedRemovedKeys ?? 0) + cleaned.strippedCount;
    }
  }
  next();
}
