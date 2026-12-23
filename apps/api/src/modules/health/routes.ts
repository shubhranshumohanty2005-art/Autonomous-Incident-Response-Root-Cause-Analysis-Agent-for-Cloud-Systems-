import { Router, type Request, type Response } from 'express';
import { HealthProbeSchema } from '@opspilot/shared';
import { checkMongoReady } from '../../lib/mongo.js';
import { checkRedisReady, type RedisLike } from '../../lib/redis.js';

export function createHealthRouter(redis: RedisLike, version = '0.1.0'): Router {
  const router = Router();

  router.get('/live', (_req: Request, res: Response) => {
    const payload = HealthProbeSchema.parse({
      status: 'ok',
      service: 'opspilot-api',
      version,
      timestamp: new Date().toISOString(),
    });
    res.status(200).json(payload);
  });

  router.get('/ready', async (_req: Request, res: Response) => {
    const mongo = checkMongoReady();
    const redisState = await checkRedisReady(redis);
    const allUp = mongo === 'up' && redisState === 'up';
    const payload = HealthProbeSchema.parse({
      status: allUp ? 'ok' : 'degraded',
      service: 'opspilot-api',
      version,
      timestamp: new Date().toISOString(),
      checks: {
        mongo,
        redis: redisState,
      },
    });
    res.status(allUp ? 200 : 503).json(payload);
  });

  return router;
}
