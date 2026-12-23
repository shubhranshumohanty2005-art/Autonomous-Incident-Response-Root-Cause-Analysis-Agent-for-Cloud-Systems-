import { Router, type Request, type Response } from 'express';
import { PaginationQuerySchema } from '@opspilot/shared';
import type { z } from 'zod';
import { buildPaginatedResult, toSkipLimit } from '../../lib/pagination.js';
import { validateRequest } from '../../middleware/validate.js';
import { ServiceModel, toServiceDto } from './model.js';

export function createServicesRouter(): Router {
  const router = Router();

  router.get(
    '/',
    validateRequest({ query: PaginationQuerySchema }),
    async (req: Request, res: Response) => {
      const orgId = req.auth!.orgId;
      const { page, limit } = req.validatedQuery as z.infer<typeof PaginationQuerySchema>;
      const { skip } = toSkipLimit(page, limit);
      const [docs, total] = await Promise.all([
        ServiceModel.find({ orgId }).sort({ tier: 1, name: 1 }).skip(skip).limit(limit),
        ServiceModel.countDocuments({ orgId }),
      ]);
      res.status(200).json(buildPaginatedResult(docs.map(toServiceDto), page, limit, total));
    },
  );

  return router;
}
