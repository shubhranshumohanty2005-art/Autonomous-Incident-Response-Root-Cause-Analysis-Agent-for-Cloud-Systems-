import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { RedisLike } from '../lib/redis.js';
import { Errors } from '../lib/errors.js';

export interface RateLimitOptions {
  redis: RedisLike;
  prefix: string;
  windowSeconds: number;
  max: number;
  keyFn: (req: Request) => string | null;
}

export function createRateLimiter(options: RateLimitOptions): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const subject = options.keyFn(req);
    if (!subject) {
      next();
      return;
    }

    const bucket = Math.floor(Date.now() / (options.windowSeconds * 1000));
    const key = `rl:${options.prefix}:${subject}:${bucket}`;
    const count = await options.redis.incr(key);
    if (count === 1) {
      await options.redis.expire(key, options.windowSeconds + 1);
    }

    const remaining = Math.max(0, options.max - count);
    res.setHeader('X-RateLimit-Limit', String(options.max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (count > options.max) {
      const ttl = await options.redis.ttl(key);
      const retryAfter = ttl > 0 ? ttl : options.windowSeconds;
      res.setHeader('Retry-After', String(retryAfter));
      next(
        Errors.tooManyRequests('Rate limit exceeded. Please try again later.', 'RATE_LIMITED', {
          retryAfterSeconds: retryAfter,
        }),
      );
      return;
    }

    next();
  };
}

export function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}
