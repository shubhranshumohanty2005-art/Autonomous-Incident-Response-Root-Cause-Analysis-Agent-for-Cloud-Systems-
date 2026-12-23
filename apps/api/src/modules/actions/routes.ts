import { Router, type Request, type Response } from 'express';
import {
  ApproveActionRequestSchema,
  DryRunActionRequestSchema,
  DryRunActionResponseSchema,
  KillSwitchRequestSchema,
  KillSwitchResponseSchema,
  ListActionsQuerySchema,
  RejectActionRequestSchema,
} from '@opspilot/shared';
import type { z } from 'zod';
import { buildPaginatedResult, toSkipLimit } from '../../lib/pagination.js';
import { APPROVER_ROLES, RESPONDER_ROLES } from '../../lib/rbac.js';
import { requireRole } from '../../middleware/auth.js';
import { validateRequest } from '../../middleware/validate.js';
import { ActionModel, toActionDto } from './model.js';
import type { ActionsService } from './service.js';

export function createActionsRouter(actionsService: ActionsService): Router {
  const router = Router();

  router.get(
    '/',
    validateRequest({ query: ListActionsQuerySchema }),
    async (req: Request, res: Response) => {
      const query = req.validatedQuery as z.infer<typeof ListActionsQuerySchema>;
      const filter: Record<string, unknown> = { orgId: req.auth!.orgId };
      if (query.status) filter['status'] = query.status;
      if (query.incidentId) filter['incidentId'] = query.incidentId;
      if (query.risk) filter['risk'] = query.risk;

      const { skip, limit } = toSkipLimit(query.page, query.limit);
      const [docs, total] = await Promise.all([
        ActionModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
        ActionModel.countDocuments(filter),
      ]);

      res.status(200).json(buildPaginatedResult(docs.map(toActionDto), query.page, limit, total));
    },
  );

  router.post(
    '/dry-run',
    requireRole(...RESPONDER_ROLES),
    validateRequest({ body: DryRunActionRequestSchema }),
    async (req: Request, res: Response) => {
      const body = req.validatedBody as z.infer<typeof DryRunActionRequestSchema>;
      const auth = req.auth!;
      const result = await actionsService.createDryRun({
        orgId: auth.orgId,
        incidentId: body.incidentId,
        action: body,
        requestedBy: auth.email,
        actorId: auth.userId,
        actorRole: auth.role,
        ip: req.ip,
        requestId: req.requestId,
      });

      res.status(200).json({
        ...DryRunActionResponseSchema.parse({
          actionId: result.action.id,
          dryRunResult: result.dryRunResult,
          risk: result.risk,
          rollbackPlan: result.rollbackPlan,
          requiredRole: result.requiredRole,
        }),
        actionHash: result.actionHash,
      });
    },
  );

  router.post(
    '/kill-switch',
    requireRole('admin'),
    validateRequest({ body: KillSwitchRequestSchema }),
    async (req: Request, res: Response) => {
      const body = req.validatedBody as z.infer<typeof KillSwitchRequestSchema>;
      const auth = req.auth!;
      const state = await actionsService.setKillSwitch({
        orgId: auth.orgId,
        enabled: body.enabled,
        reason: body.reason,
        actorId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        ip: req.ip,
        requestId: req.requestId,
      });
      res.status(200).json(KillSwitchResponseSchema.parse(state));
    },
  );

  router.post(
    '/:id/approve',
    requireRole(...APPROVER_ROLES),
    validateRequest({ body: ApproveActionRequestSchema.optional() }),
    async (req: Request, res: Response) => {
      const auth = req.auth!;
      const body = (req.validatedBody as z.infer<typeof ApproveActionRequestSchema> | undefined) ?? {};
      const action = await actionsService.approveAction({
        orgId: auth.orgId,
        actionId: String(req.params['id']),
        actorId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        totpCode: body.totpCode,
        actionHash: body.actionHash,
        ip: req.ip,
        requestId: req.requestId,
      });
      res.status(200).json({ action });
    },
  );

  router.post(
    '/:id/reject',
    requireRole(...RESPONDER_ROLES),
    validateRequest({ body: RejectActionRequestSchema }),
    async (req: Request, res: Response) => {
      const body = req.validatedBody as z.infer<typeof RejectActionRequestSchema>;
      const auth = req.auth!;
      const action = await actionsService.rejectAction({
        orgId: auth.orgId,
        actionId: String(req.params['id']),
        reason: body.reason,
        actorId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        ip: req.ip,
        requestId: req.requestId,
      });
      res.status(200).json({ action });
    },
  );

  return router;
}
