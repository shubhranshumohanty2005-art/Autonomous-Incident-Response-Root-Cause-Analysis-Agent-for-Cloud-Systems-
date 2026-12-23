import { Router, type Request, type Response } from 'express';
import {
  IngestAcceptedResponseSchema,
  IngestAlertsRequestSchema,
  IngestDeployRequestSchema,
  IngestEventRequestSchema,
} from '@opspilot/shared';
import type { Logger } from 'pino';
import type { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import type { RedisLike } from '../../lib/redis.js';
import { validateRequest } from '../../middleware/validate.js';
import type { QueueManager } from '../../queues/index.js';
import { AlertModel } from '../alerts/model.js';
import { recordAudit } from '../audit/service.js';
import { DeploymentModel } from '../deployments/model.js';
import { createIngestAuthMiddleware } from './auth.js';

const IDEMPOTENCY_TTL_SECONDS = 86_400;

async function claimIdempotencyKey(
  redis: RedisLike,
  scope: string,
  key: string,
): Promise<boolean> {
  const res = await redis.set(`ingest:idem:${scope}:${key}`, '1', {
    ex: IDEMPOTENCY_TTL_SECONDS,
    nx: true,
  });
  return res === 'OK';
}

export function createIngestRouter(
  env: AppEnv,
  redis: RedisLike,
  queues: QueueManager,
  logger: Logger,
): Router {
  const router = Router();

  router.post(
    '/alerts',
    createIngestAuthMiddleware({
      env,
      requiredScope: 'ingest:alerts',
      allowWebhookHmac: true,
      logger,
    }),
    validateRequest({ body: IngestAlertsRequestSchema }),
    async (req: Request, res: Response) => {
      const body = req.validatedBody as z.infer<typeof IngestAlertsRequestSchema>;
      const batchKey = req.header('idempotency-key')?.trim();

      if (batchKey) {
        const claimed = await claimIdempotencyKey(redis, 'alerts', batchKey);
        if (!claimed) {
          res.status(202).json(
            IngestAcceptedResponseSchema.parse({
              accepted: 0,
              deduplicated: body.alerts.length,
              jobIds: [],
            }),
          );
          return;
        }
      }

      let accepted = 0;
      let deduplicated = 0;
      const jobIds: string[] = [];

      for (const item of body.alerts) {
        const itemKey = `${item.fingerprint}:${item.startsAt}`;
        const claimed = await claimIdempotencyKey(redis, 'alert-item', itemKey);
        if (!claimed) {
          deduplicated += 1;
          continue;
        }

        const doc = await AlertModel.create({
          fingerprint: item.fingerprint,
          service: item.service,
          signal: item.signal,
          severity: item.severity,
          category: item.category,
          value: item.value,
          threshold: item.threshold,
          summary: item.summary,
          labels: item.labels,
          startsAt: new Date(item.startsAt),
          endsAt: item.endsAt ? new Date(item.endsAt) : null,
          incidentId: null,
        });

        const job = await queues.enqueueAlert(
          {
            kind: 'alert',
            source: body.source,
            idempotencyKey: itemKey,
            recordId: doc._id.toString(),
            service: item.service,
            receivedAt: new Date().toISOString(),
          },
          `alert-${doc._id.toString()}`,
        );
        jobIds.push(job.id);
        accepted += 1;
      }

      await recordAudit(
        {
          actorId: req.apiKey ? `api_key:${req.apiKey.id}` : 'webhook:hmac',
          actorRole: 'system',
          eventType: 'ingest.alerts',
          resourceType: 'alert',
          resourceId: batchKey ?? 'batch',
          outcome: 'succeeded',
          ip: req.ip,
          requestId: req.requestId,
          metadata: { accepted, deduplicated, source: body.source },
        },
        logger,
      );

      res.status(202).json(IngestAcceptedResponseSchema.parse({ accepted, deduplicated, jobIds }));
    },
  );

  router.post(
    '/deploys',
    createIngestAuthMiddleware({
      env,
      requiredScope: 'ingest:deploys',
      allowWebhookHmac: true,
      logger,
    }),
    validateRequest({ body: IngestDeployRequestSchema }),
    async (req: Request, res: Response) => {
      const body = req.validatedBody as z.infer<typeof IngestDeployRequestSchema>;
      const idemKey =
        req.header('idempotency-key')?.trim() || `${body.service}:${body.commitSha}`;

      const claimed = await claimIdempotencyKey(redis, 'deploys', idemKey);
      if (!claimed) {
        res.status(202).json(
          IngestAcceptedResponseSchema.parse({
            accepted: 0,
            deduplicated: 1,
            jobIds: [],
          }),
        );
        return;
      }

      const existing = await DeploymentModel.findOne({
        service: body.service,
        commitSha: body.commitSha,
      });
      if (existing) {
        res.status(202).json(
          IngestAcceptedResponseSchema.parse({
            accepted: 0,
            deduplicated: 1,
            jobIds: [],
          }),
        );
        return;
      }

      const doc = await DeploymentModel.create({
        service: body.service,
        commitSha: body.commitSha,
        previousSha: body.previousSha ?? null,
        author: body.author,
        diffSummary: body.diffSummary,
        status: body.status,
        deployedAt: new Date(body.deployedAt),
        version: body.version,
      });

      const job = await queues.enqueueAlert(
        {
          kind: 'deploy',
          source: req.ingestAuthMethod ?? 'api_key',
          idempotencyKey: idemKey,
          recordId: doc._id.toString(),
          service: body.service,
          receivedAt: new Date().toISOString(),
        },
        `deploy-${doc._id.toString()}`,
      );

      res.status(202).json(
        IngestAcceptedResponseSchema.parse({
          accepted: 1,
          deduplicated: 0,
          jobIds: [job.id],
        }),
      );
    },
  );

  router.post(
    '/events',
    createIngestAuthMiddleware({
      env,
      requiredScope: 'ingest:events',
      allowWebhookHmac: false,
      logger,
    }),
    validateRequest({ body: IngestEventRequestSchema }),
    async (req: Request, res: Response) => {
      const body = req.validatedBody as z.infer<typeof IngestEventRequestSchema>;
      const idemKey = req.header('idempotency-key')?.trim() || body.eventId;

      const claimed = await claimIdempotencyKey(redis, 'events', idemKey);
      if (!claimed) {
        res.status(202).json(
          IngestAcceptedResponseSchema.parse({
            accepted: 0,
            deduplicated: 1,
            jobIds: [],
          }),
        );
        return;
      }

      const job = await queues.enqueueAlert(
        {
          kind: 'event',
          source: req.apiKey ? `api_key:${req.apiKey.prefix}` : 'api_key',
          idempotencyKey: idemKey,
          recordId: body.eventId,
          service: body.service,
          receivedAt: new Date().toISOString(),
        },
        `event-${body.eventId}`,
      );

      res.status(202).json(
        IngestAcceptedResponseSchema.parse({
          accepted: 1,
          deduplicated: 0,
          jobIds: [job.id],
        }),
      );
    },
  );

  return router;
}
