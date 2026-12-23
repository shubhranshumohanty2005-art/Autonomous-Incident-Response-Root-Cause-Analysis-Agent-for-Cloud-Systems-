import { Router, type Request, type Response } from 'express';
import { PaginationQuerySchema } from '@opspilot/shared';
import { z } from 'zod';
import { buildPaginatedResult, toSkipLimit } from '../../lib/pagination.js';
import { requireRole } from '../../middleware/auth.js';
import { validateRequest } from '../../middleware/validate.js';
import { AuditLogModel, toAuditLogDto } from './model.js';
import { verifyAuditChain } from './service.js';

const ListAuditQuerySchema = PaginationQuerySchema.extend({
  actorId: z.string().max(160).optional(),
  eventType: z.string().max(120).optional(),
  resourceType: z.string().max(80).optional(),
});

export function createAuditRouter(): Router {
  const router = Router();
  router.use(requireRole('admin'));

  router.get('/verify', async (req: Request, res: Response) => {
    const result = await verifyAuditChain(req.auth!.orgId);
    res.status(result.valid ? 200 : 409).json(result);
  });

  router.get(
    '/',
    validateRequest({ query: ListAuditQuerySchema }),
    async (req: Request, res: Response) => {
      const query = req.validatedQuery as z.infer<typeof ListAuditQuerySchema>;
      const filter: Record<string, unknown> = { orgId: req.auth!.orgId };
      if (query.actorId) filter['actorId'] = query.actorId;
      if (query.eventType) filter['eventType'] = query.eventType;
      if (query.resourceType) filter['resourceType'] = query.resourceType;

      const { skip, limit } = toSkipLimit(query.page, query.limit);
      const [docs, total] = await Promise.all([
        AuditLogModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
        AuditLogModel.countDocuments(filter),
      ]);

      res.status(200).json(buildPaginatedResult(docs.map(toAuditLogDto), query.page, limit, total));
    },
  );

  return router;
}
