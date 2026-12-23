import { Router, type Request, type Response } from 'express';
import {
  KnowledgeSearchRequestSchema,
  KnowledgeSearchResponseSchema,
  PaginationQuerySchema,
} from '@opspilot/shared';
import type { Logger } from 'pino';
import type { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { buildPaginatedResult, toSkipLimit } from '../../lib/pagination.js';
import { validateRequest } from '../../middleware/validate.js';
import { AiServiceBridge } from '../ai/bridge.js';
import { KnowledgeDocModel, toKnowledgeDocDto } from './model.js';

export function createKnowledgeRouter(
  env: Pick<AppEnv, 'AI_SERVICE_URL' | 'INTERNAL_SERVICE_TOKEN'>,
  logger?: Logger,
  aiBridge?: AiServiceBridge,
): Router {
  const router = Router();
  const bridge = aiBridge ?? new AiServiceBridge(env, undefined, logger);

  router.get(
    '/',
    validateRequest({ query: PaginationQuerySchema }),
    async (req: Request, res: Response) => {
      const orgId = req.auth!.orgId;
      const { page, limit } = req.validatedQuery as z.infer<typeof PaginationQuerySchema>;
      const { skip } = toSkipLimit(page, limit);
      const [docs, total] = await Promise.all([
        KnowledgeDocModel.find({ orgId }).sort({ indexedAt: -1 }).skip(skip).limit(limit),
        KnowledgeDocModel.countDocuments({ orgId }),
      ]);
      res.status(200).json(buildPaginatedResult(docs.map(toKnowledgeDocDto), page, limit, total));
    },
  );

  router.post(
    '/search',
    validateRequest({ body: KnowledgeSearchRequestSchema }),
    async (req: Request, res: Response) => {
      const orgId = req.auth!.orgId;
      const body = req.validatedBody as z.infer<typeof KnowledgeSearchRequestSchema>;

      // Always inject orgId server-side — never trust request body for tenant scope
      const result = await bridge.searchKnowledge({
        orgId,
        query: body.query,
        service: body.service,
        topK: body.topK,
        requestId: req.requestId,
      });

      res.status(200).json(KnowledgeSearchResponseSchema.parse(result));
    },
  );

  return router;
}
