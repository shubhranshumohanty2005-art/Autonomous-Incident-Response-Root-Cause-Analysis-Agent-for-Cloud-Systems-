import { Router, type Request, type Response } from 'express';
import {
  ModelHealthResponseSchema,
  ModelOverrideRequestSchema,
  ModelTestRequestSchema,
} from '@opspilot/shared';
import type { Logger } from 'pino';
import type { z } from 'zod';
import { Errors } from '../../lib/errors.js';
import { ADMIN_ROLES } from '../../lib/rbac.js';
import { redactTextForOrg } from '../../lib/redaction.js';
import { requireRole } from '../../middleware/auth.js';
import { validateRequest } from '../../middleware/validate.js';
import type { AiServiceBridge } from '../ai/bridge.js';
import { recordAudit } from '../audit/service.js';
import type { NotificationService } from '../notifications/service.js';

export function createModelsRouter(
  aiBridge: AiServiceBridge,
  notificationService?: NotificationService,
  logger?: Logger,
): Router {
  const router = Router();

  // Strictly admin-only for all model health, testing, override, and catalog sync endpoints
  router.use(requireRole(...ADMIN_ROLES));

  router.get('/health', async (req: Request, res: Response) => {
    const result = await aiBridge.getModelHealth(req.requestId);
    if (!result.ok) {
      throw Errors.badGateway(
        'AI service model health endpoint is unreachable or returned an invalid response',
        'AI_SERVICE_UNAVAILABLE',
      );
    }
    res.status(200).json(ModelHealthResponseSchema.parse(result.data));
  });

  router.post(
    '/test',
    validateRequest({ body: ModelTestRequestSchema }),
    async (req: Request, res: Response) => {
      const auth = req.auth!;
      const body = req.validatedBody as z.infer<typeof ModelTestRequestSchema>;

      const result = await aiBridge.testModel(body, req.requestId);
      if (!result.ok) {
        await recordAudit(
          {
            orgId: auth.orgId,
            actorId: auth.userId,
            actorRole: auth.role,
            eventType: 'model.health.tested',
            resourceType: 'model',
            resourceId: `${body.provider}:${body.model}`,
            outcome: 'failed',
            ip: req.ip,
            requestId: req.requestId,
            metadata: {
              provider: body.provider,
              model: body.model,
              role: body.role ?? null,
              error: result.message,
            },
          },
          logger,
        );
        throw Errors.badGateway(
          'AI service model test endpoint is unreachable or returned an invalid response',
          'AI_SERVICE_UNAVAILABLE',
        );
      }

      await recordAudit(
        {
          orgId: auth.orgId,
          actorId: auth.userId,
          actorRole: auth.role,
          eventType: 'model.health.tested',
          resourceType: 'model',
          resourceId: `${body.provider}:${body.model}`,
          outcome: 'succeeded',
          ip: req.ip,
          requestId: req.requestId,
          metadata: {
            provider: body.provider,
            model: body.model,
            role: body.role ?? null,
            verified: result.data.probe.verified,
            structuredOutputOk: result.data.probe.structuredOutputOk,
            citationOk: result.data.probe.citationOk,
            injectionResistOk: result.data.probe.injectionResistOk,
            latencyMs: result.data.probe.latencyMs,
          },
        },
        logger,
      );

      res.status(200).json(result.data);
    },
  );

  router.post(
    '/override',
    validateRequest({ body: ModelOverrideRequestSchema }),
    async (req: Request, res: Response) => {
      const auth = req.auth!;
      const body = req.validatedBody as z.infer<typeof ModelOverrideRequestSchema>;

      if ((body.provider === null) !== (body.model === null)) {
        throw Errors.badRequest(
          'Both provider and model must be specified, or both must be null to clear an override',
          'INVALID_MODEL_OVERRIDE',
        );
      }

      const safeReason =
        body.reason !== undefined ? await redactTextForOrg(auth.orgId, body.reason) : undefined;

      const result = await aiBridge.overrideModel(
        {
          role: body.role,
          provider: body.provider,
          model: body.model,
          ...(safeReason !== undefined ? { reason: safeReason } : {}),
        },
        req.requestId,
      );

      if (!result.ok) {
        throw Errors.badGateway(
          'AI service model override endpoint is unreachable or returned an error',
          'AI_SERVICE_UNAVAILABLE',
        );
      }

      await recordAudit(
        {
          orgId: auth.orgId,
          actorId: auth.userId,
          actorRole: auth.role,
          eventType: 'model.override.changed',
          resourceType: 'model_override',
          resourceId: body.role,
          outcome: 'succeeded',
          ip: req.ip,
          requestId: req.requestId,
          metadata: {
            role: body.role,
            provider: body.provider,
            model: body.model,
            reason: safeReason ?? null,
          },
        },
        logger,
      );

      await notificationService?.notifyModelSwitch({
        orgId: auth.orgId,
        role: body.role,
        fromProvider: 'manual',
        fromModel: 'override',
        toProvider: body.provider ?? 'auto',
        toModel: body.model ?? 'auto',
        reason: 'manual_override',
        detail:
          safeReason ??
          (body.provider ? 'Manual model override configured by admin' : 'Manual override cleared'),
      });

      const parsedHealth = ModelHealthResponseSchema.safeParse(result.data);
      res.status(200).json(parsedHealth.success ? parsedHealth.data : result.data);
    },
  );

  router.post('/sync', async (req: Request, res: Response) => {
    const auth = req.auth!;
    const result = await aiBridge.syncModelCatalog(req.requestId);
    if (!result.ok) {
      throw Errors.badGateway(
        'AI service model catalog sync endpoint is unreachable or returned an error',
        'AI_SERVICE_UNAVAILABLE',
      );
    }

    await recordAudit(
      {
        orgId: auth.orgId,
        actorId: auth.userId,
        actorRole: auth.role,
        eventType: 'model.catalog.synced',
        resourceType: 'model_catalog',
        resourceId: 'all',
        outcome: 'succeeded',
        ip: req.ip,
        requestId: req.requestId,
        metadata: {
          catalogLastSyncedAt:
            typeof result.data['catalogLastSyncedAt'] === 'string'
              ? result.data['catalogLastSyncedAt']
              : null,
        },
      },
      logger,
    );

    const parsedHealth = ModelHealthResponseSchema.safeParse(result.data);
    res.status(200).json(parsedHealth.success ? parsedHealth.data : result.data);
  });

  return router;
}
