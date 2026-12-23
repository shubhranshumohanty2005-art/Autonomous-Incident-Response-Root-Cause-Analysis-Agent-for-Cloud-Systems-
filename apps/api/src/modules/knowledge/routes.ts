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
import { KnowledgeDocModel, toKnowledgeDocDto } from './model.js';

export function createKnowledgeRouter(
  env: Pick<AppEnv, 'AI_SERVICE_URL' | 'INTERNAL_SERVICE_TOKEN'>,
  logger?: Logger,
): Router {
  const router = Router();

  router.get(
    '/',
    validateRequest({ query: PaginationQuerySchema }),
    async (req: Request, res: Response) => {
      const { page, limit } = req.validatedQuery as z.infer<typeof PaginationQuerySchema>;
      const { skip } = toSkipLimit(page, limit);
      const [docs, total] = await Promise.all([
        KnowledgeDocModel.find().sort({ indexedAt: -1 }).skip(skip).limit(limit),
        KnowledgeDocModel.countDocuments(),
      ]);
      res.status(200).json(buildPaginatedResult(docs.map(toKnowledgeDocDto), page, limit, total));
    },
  );

  router.post(
    '/search',
    validateRequest({ body: KnowledgeSearchRequestSchema }),
    async (req: Request, res: Response) => {
      const body = req.validatedBody as z.infer<typeof KnowledgeSearchRequestSchema>;
      const endpoint = `${env.AI_SERVICE_URL.replace(/\/$/, '')}/internal/knowledge/search`;

      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5_000);
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${env.INTERNAL_SERVICE_TOKEN}`,
            ...(req.requestId ? { 'X-Request-Id': req.requestId } : {}),
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        clearTimeout(timeout);

        if (response.ok) {
          const data = await response.json();
          res.status(200).json(KnowledgeSearchResponseSchema.parse(data));
          return;
        }
        logger?.warn(
          { status: response.status, endpoint },
          'AI knowledge search returned non-OK status; returning explicit no-match response',
        );
      } catch (err) {
        logger?.warn(
          { err, endpoint },
          'AI knowledge search unavailable; returning explicit no-match response without fabricating citations',
        );
      }

      res.status(200).json(
        KnowledgeSearchResponseSchema.parse({
          query: body.query,
          citations: [],
          noRelevantMatch: true,
        }),
      );
    },
  );

  return router;
}
