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
import { redactDataForOrg, redactTextForOrg } from '../../lib/redaction.js';
import { validateRequest } from '../../middleware/validate.js';
import type { QueueManager } from '../../queues/index.js';
import type { SocketEmitter } from '../../sockets/emitter.js';
import { AlertModel } from '../alerts/model.js';
import { recordAudit } from '../audit/service.js';
import { DeploymentModel } from '../deployments/model.js';
import { toIncidentDto } from '../incidents/model.js';
import type { NotificationService } from '../notifications/service.js';
import { createIngestAuthMiddleware } from './auth.js';
import { correlateAlertIntoIncident } from './correlator.js';

const IDEMPOTENCY_TTL_SECONDS = 86_400;

async function claimIdempotencyKey(
  redis: RedisLike,
  orgId: string,
  scope: string,
  key: string,
): Promise<boolean> {
  const res = await redis.set(`ingest:idem:${orgId}:${scope}:${key}`, '1', {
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
  socketEmitter?: SocketEmitter,
  notificationService?: NotificationService,
): Router {
  const router = Router();

  const resolveIngestOrgId = (req: Request): string => {
    // Strictly derive orgId from verified hashed API key or server default — NEVER from request body!
    return req.apiKey?.orgId ?? env.DEFAULT_ORG_ID;
  };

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
      const orgId = resolveIngestOrgId(req);
      const body = req.validatedBody as z.infer<typeof IngestAlertsRequestSchema>;
      const batchKey = req.header('idempotency-key')?.trim();

      if (batchKey) {
        const claimed = await claimIdempotencyKey(redis, orgId, 'alerts', batchKey);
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
        const claimed = await claimIdempotencyKey(redis, orgId, 'alert-item', itemKey);
        if (!claimed) {
          deduplicated += 1;
          continue;
        }

        // Pre-storage deterministic secret & PII redaction before writing to MongoDB or queues
        const safeSummary = item.summary ? await redactTextForOrg(orgId, item.summary) : undefined;
        const safeLabels = await redactDataForOrg(orgId, item.labels ?? {});

        const doc = await AlertModel.create({
          orgId,
          fingerprint: item.fingerprint,
          service: item.service,
          signal: item.signal,
          severity: item.severity,
          category: item.category,
          value: item.value,
          threshold: item.threshold,
          summary: safeSummary,
          labels: safeLabels,
          startsAt: new Date(item.startsAt),
          endsAt: item.endsAt ? new Date(item.endsAt) : null,
          incidentId: null,
        });

        // Correlate burst/related alerts into one incident with cooldown/hysteresis
        const correlated = await correlateAlertIntoIncident({
          orgId,
          alert: doc,
          redis,
          windowSeconds: env.ALERT_CORRELATION_WINDOW_SECONDS,
          cooldownSeconds: env.ALERT_COOLDOWN_SECONDS,
          notificationService,
        });

        if (correlated.created) {
          socketEmitter?.emitIncidentCreated(toIncidentDto(correlated.incident), orgId);
        } else {
          socketEmitter?.emitIncidentUpdated(toIncidentDto(correlated.incident), undefined, orgId);
        }

        const job = await queues.enqueueAlert(
          {
            orgId,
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
          orgId,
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
      const orgId = resolveIngestOrgId(req);
      const body = req.validatedBody as z.infer<typeof IngestDeployRequestSchema>;
      const idemKey =
        req.header('idempotency-key')?.trim() || `${body.service}:${body.commitSha}`;

      const claimed = await claimIdempotencyKey(redis, orgId, 'deploys', idemKey);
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
        orgId,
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

      // Redact secrets/PII in commit diff summaries and author emails before DB persistence
      const safeDiffSummary = await redactTextForOrg(orgId, body.diffSummary);
      const safeAuthor = await redactTextForOrg(orgId, body.author);

      const doc = await DeploymentModel.create({
        orgId,
        service: body.service,
        commitSha: body.commitSha,
        previousSha: body.previousSha ?? null,
        author: safeAuthor,
        diffSummary: safeDiffSummary,
        status: body.status,
        deployedAt: new Date(body.deployedAt),
        version: body.version,
      });

      const job = await queues.enqueueAlert(
        {
          orgId,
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
      const orgId = resolveIngestOrgId(req);
      const body = req.validatedBody as z.infer<typeof IngestEventRequestSchema>;
      const idemKey = req.header('idempotency-key')?.trim() || body.eventId;

      const claimed = await claimIdempotencyKey(redis, orgId, 'events', idemKey);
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

      // Redact before logging/auditing/queuing
      const safeMessage = await redactTextForOrg(orgId, body.message);
      const safeAttrs = await redactDataForOrg(orgId, body.attributes ?? {});

      const job = await queues.enqueueAlert(
        {
          orgId,
          kind: 'event',
          source: req.apiKey ? `api_key:${req.apiKey.prefix}` : 'api_key',
          idempotencyKey: idemKey,
          recordId: body.eventId,
          service: body.service,
          receivedAt: new Date().toISOString(),
        },
        `event-${body.eventId}`,
      );

      await recordAudit(
        {
          orgId,
          actorId: req.apiKey ? `api_key:${req.apiKey.id}` : 'api_key:unknown',
          actorRole: 'system',
          eventType: 'ingest.event',
          resourceType: 'event',
          resourceId: body.eventId,
          outcome: 'succeeded',
          ip: req.ip,
          requestId: req.requestId,
          metadata: { service: body.service, kind: body.kind, message: safeMessage, attributes: safeAttrs },
        },
        logger,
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
