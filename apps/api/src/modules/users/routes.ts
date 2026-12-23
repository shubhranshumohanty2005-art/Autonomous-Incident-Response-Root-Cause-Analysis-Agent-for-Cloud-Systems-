import { Router, type Request, type Response } from 'express';
import { PaginationQuerySchema, UpdateUserRoleRequestSchema } from '@opspilot/shared';
import type { Logger } from 'pino';
import type { z } from 'zod';
import { Errors } from '../../lib/errors.js';
import { buildPaginatedResult, toSkipLimit } from '../../lib/pagination.js';
import { requireRole } from '../../middleware/auth.js';
import { validateRequest } from '../../middleware/validate.js';
import { recordAudit } from '../audit/service.js';
import { toUserDto, UserModel } from './model.js';

export function createUsersRouter(logger?: Logger): Router {
  const router = Router();
  router.use(requireRole('admin'));

  router.get(
    '/',
    validateRequest({ query: PaginationQuerySchema }),
    async (req: Request, res: Response) => {
      const orgId = req.auth!.orgId;
      const { page, limit } = req.validatedQuery as z.infer<typeof PaginationQuerySchema>;
      const { skip } = toSkipLimit(page, limit);
      const [docs, total] = await Promise.all([
        UserModel.find({ orgId }).sort({ createdAt: -1 }).skip(skip).limit(limit),
        UserModel.countDocuments({ orgId }),
      ]);
      res.status(200).json(buildPaginatedResult(docs.map(toUserDto), page, limit, total));
    },
  );

  router.patch(
    '/:id/role',
    validateRequest({ body: UpdateUserRoleRequestSchema }),
    async (req: Request, res: Response) => {
      const orgId = req.auth!.orgId;
      const { role } = req.validatedBody as z.infer<typeof UpdateUserRoleRequestSchema>;
      const target = await UserModel.findOne({ _id: req.params['id'], orgId });
      if (!target) {
        throw Errors.notFound('User not found', 'USER_NOT_FOUND');
      }
      const previousRole = target.role;
      target.role = role;
      await target.save();

      await recordAudit(
        {
          orgId,
          actorId: req.auth!.userId,
          actorRole: req.auth!.role,
          eventType: 'user.role.updated',
          resourceType: 'user',
          resourceId: target._id.toString(),
          outcome: 'succeeded',
          ip: req.ip,
          requestId: req.requestId,
          metadata: { previousRole, newRole: role },
        },
        logger,
      );

      res.status(200).json({ user: toUserDto(target) });
    },
  );

  return router;
}
