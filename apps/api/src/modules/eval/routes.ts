import { Router, type Request, type Response } from 'express';
import { PaginationQuerySchema, TriggerEvalRequestSchema } from '@opspilot/shared';
import type { Logger } from 'pino';
import type { z } from 'zod';
import { buildPaginatedResult, toSkipLimit } from '../../lib/pagination.js';
import { RESPONDER_ROLES } from '../../lib/rbac.js';
import { requireRole } from '../../middleware/auth.js';
import { validateRequest } from '../../middleware/validate.js';
import { recordAudit } from '../audit/service.js';
import { EvalRunModel, toEvalRunDto } from './model.js';

export function createEvalRouter(logger?: Logger): Router {
  const router = Router();

  router.get(
    '/runs',
    validateRequest({ query: PaginationQuerySchema }),
    async (req: Request, res: Response) => {
      const orgId = req.auth!.orgId;
      const { page, limit } = req.validatedQuery as z.infer<typeof PaginationQuerySchema>;
      const { skip } = toSkipLimit(page, limit);
      const [docs, total] = await Promise.all([
        EvalRunModel.find({ orgId }).sort({ startedAt: -1 }).skip(skip).limit(limit),
        EvalRunModel.countDocuments({ orgId }),
      ]);
      res.status(200).json(buildPaginatedResult(docs.map(toEvalRunDto), page, limit, total));
    },
  );

  router.post(
    '/runs',
    requireRole(...RESPONDER_ROLES),
    validateRequest({ body: TriggerEvalRequestSchema }),
    async (req: Request, res: Response) => {
      const orgId = req.auth!.orgId;
      const body = req.validatedBody as z.infer<typeof TriggerEvalRequestSchema>;
      const scenarioCount =
        body.scenarioIds?.length && body.scenarioIds.length > 0 ? body.scenarioIds.length : 1;

      const doc = await EvalRunModel.create({
        orgId,
        label: body.label,
        config: {
          provider: body.provider,
          mode: body.mode,
          ragEnabled: body.ragEnabled,
          scenarioCount,
        },
        metrics: {
          top1Accuracy: 0,
          top3Accuracy: 0,
          medianDiagnosisMs: 0,
          alertNoiseReduction: 0,
          citationValidity: 0,
          totalTokens: 0,
          avgLatencyMs: 0,
        },
        status: 'queued',
        results: [],
        startedAt: new Date(),
        finishedAt: null,
      });

      await recordAudit(
        {
          orgId,
          actorId: req.auth!.userId,
          actorRole: req.auth!.role,
          eventType: 'eval.run.queued',
          resourceType: 'eval_run',
          resourceId: doc._id.toString(),
          outcome: 'succeeded',
          ip: req.ip,
          requestId: req.requestId,
          metadata: { label: body.label, provider: body.provider, mode: body.mode },
        },
        logger,
      );

      res.status(202).json({ run: toEvalRunDto(doc) });
    },
  );

  return router;
}
