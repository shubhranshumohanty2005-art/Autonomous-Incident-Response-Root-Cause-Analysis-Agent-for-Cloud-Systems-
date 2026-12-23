import { Router, type Request, type Response } from 'express';
import { trusted } from 'mongoose';
import {
  IncidentDetailResponseSchema,
  IncidentTimelineEntrySchema,
  ListIncidentsQuerySchema,
  ResolveIncidentRequestSchema,
} from '@opspilot/shared';
import type { Logger } from 'pino';
import type { z } from 'zod';
import { Errors } from '../../lib/errors.js';
import { buildPaginatedResult, toSkipLimit } from '../../lib/pagination.js';
import { RESPONDER_ROLES } from '../../lib/rbac.js';
import { redactTextForOrg } from '../../lib/redaction.js';
import { requireRole } from '../../middleware/auth.js';
import { validateRequest } from '../../middleware/validate.js';
import type { QueueManager } from '../../queues/index.js';
import type { SocketEmitter } from '../../sockets/emitter.js';
import { ActionModel, toActionDto } from '../actions/model.js';
import { AgentStepModel, toAgentStepDto } from '../agentsteps/model.js';
import { AlertModel } from '../alerts/model.js';
import { recordAudit } from '../audit/service.js';
import { DeploymentModel } from '../deployments/model.js';
import { EvidenceModel, toEvidenceDto } from '../evidence/model.js';
import { HypothesisModel, toHypothesisDto } from '../hypotheses/model.js';
import { PostmortemModel } from '../postmortems/model.js';
import { IncidentModel, toIncidentDto } from './model.js';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function createIncidentsRouter(
  queues: QueueManager,
  emitter?: SocketEmitter,
  logger?: Logger,
): Router {
  const router = Router();

  router.get(
    '/',
    validateRequest({ query: ListIncidentsQuerySchema }),
    async (req: Request, res: Response) => {
      const orgId = req.auth!.orgId;
      const query = req.validatedQuery as z.infer<typeof ListIncidentsQuerySchema>;
      const filter: Record<string, unknown> = { orgId };
      if (query.status) filter['status'] = query.status;
      if (query.severity) filter['severity'] = query.severity;
      if (query.service) filter['services'] = query.service;
      if (query.search) {
        filter['title'] = trusted({ $regex: escapeRegex(query.search), $options: 'i' });
      }

      const { skip, limit } = toSkipLimit(query.page, query.limit);
      const [docs, total] = await Promise.all([
        IncidentModel.find(filter).sort({ startedAt: -1 }).skip(skip).limit(limit),
        IncidentModel.countDocuments(filter),
      ]);

      res.status(200).json(buildPaginatedResult(docs.map(toIncidentDto), query.page, limit, total));
    },
  );

  router.get('/:id', async (req: Request, res: Response) => {
    const orgId = req.auth!.orgId;
    const id = String(req.params['id']);
    const incident = await IncidentModel.findOne({ _id: id, orgId });
    if (!incident) {
      throw Errors.notFound('Incident not found', 'INCIDENT_NOT_FOUND');
    }
    const [evidence, hypotheses, agentSteps, actions, postmortem] = await Promise.all([
      EvidenceModel.find({ incidentId: id, orgId }).sort({ createdAt: 1 }),
      HypothesisModel.find({ incidentId: id, orgId }).sort({ rank: 1 }),
      AgentStepModel.find({ incidentId: id, orgId }).sort({ stepIndex: 1 }),
      ActionModel.find({ incidentId: id, orgId }).sort({ createdAt: -1 }),
      PostmortemModel.findOne({ incidentId: id, orgId }).select({ _id: 1 }),
    ]);

    const payload = IncidentDetailResponseSchema.parse({
      incident: toIncidentDto(incident),
      evidence: evidence.map(toEvidenceDto),
      hypotheses: hypotheses.map(toHypothesisDto),
      agentSteps: agentSteps.map(toAgentStepDto),
      actions: actions.map(toActionDto),
      postmortemId: postmortem ? postmortem._id.toString() : null,
    });
    res.status(200).json(payload);
  });

  router.get('/:id/timeline', async (req: Request, res: Response) => {
    const orgId = req.auth!.orgId;
    const id = String(req.params['id']);
    const incident = await IncidentModel.findOne({ _id: id, orgId });
    if (!incident) {
      throw Errors.notFound('Incident not found', 'INCIDENT_NOT_FOUND');
    }

    const windowStart = new Date(incident.startedAt.getTime() - 30 * 60 * 1000);
    const windowEnd = incident.resolvedAt ?? new Date();

    const [alerts, deploys, steps, hypotheses, actions] = await Promise.all([
      AlertModel.find({ incidentId: id, orgId }).sort({ startsAt: 1 }),
      DeploymentModel.find({
        orgId,
        service: trusted({ $in: incident.services }),
        deployedAt: trusted({ $gte: windowStart, $lte: windowEnd }),
      }).sort({ deployedAt: 1 }),
      AgentStepModel.find({ incidentId: id, orgId }).sort({ startedAt: 1 }),
      HypothesisModel.find({ incidentId: id, orgId }).sort({ createdAt: 1 }),
      ActionModel.find({ incidentId: id, orgId }).sort({ createdAt: 1 }),
    ]);

    const entries: Array<z.infer<typeof IncidentTimelineEntrySchema>> = [
      ...alerts.map((a) => ({
        id: `alert-${a._id.toString()}`,
        timestamp: a.startsAt.toISOString(),
        kind: 'alert' as const,
        title: `${a.service}: ${a.category} (${a.signal})`,
        detail: a.summary ?? `value=${a.value}`,
        severity: a.severity,
        sourceRef: a.fingerprint,
      })),
      ...deploys.map((d) => ({
        id: `deploy-${d._id.toString()}`,
        timestamp: d.deployedAt.toISOString(),
        kind: 'deploy' as const,
        title: `Deploy ${d.service} @ ${d.commitSha.slice(0, 7)}`,
        detail: d.diffSummary,
        sourceRef: d.commitSha,
      })),
      ...steps.map((s) => ({
        id: `step-${s._id.toString()}`,
        timestamp: s.startedAt.toISOString(),
        kind: 'agent_step' as const,
        title: `${s.agent} (${s.status})`,
        detail: s.outputSummary,
      })),
      ...hypotheses.map((h) => ({
        id: `hyp-${h._id.toString()}`,
        timestamp: h.createdAt.toISOString(),
        kind: 'hypothesis' as const,
        title: `Hypothesis #${h.rank}: ${h.culprit}`,
        detail: h.summary,
      })),
      ...actions.map((a) => ({
        id: `action-${a._id.toString()}`,
        timestamp: a.createdAt.toISOString(),
        kind: 'action' as const,
        title: `Action ${a.type} (${a.status})`,
        detail: a.rollbackPlan,
      })),
    ];

    entries.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
    res.status(200).json({
      items: entries.map((e) => IncidentTimelineEntrySchema.parse(e)),
    });
  });

  router.get('/:id/evidence', async (req: Request, res: Response) => {
    const orgId = req.auth!.orgId;
    const id = String(req.params['id']);
    const exists = await IncidentModel.exists({ _id: id, orgId });
    if (!exists) {
      throw Errors.notFound('Incident not found', 'INCIDENT_NOT_FOUND');
    }
    const docs = await EvidenceModel.find({ incidentId: id, orgId }).sort({ createdAt: 1 });
    res.status(200).json({ items: docs.map(toEvidenceDto) });
  });

  router.get('/:id/hypotheses', async (req: Request, res: Response) => {
    const orgId = req.auth!.orgId;
    const id = String(req.params['id']);
    const exists = await IncidentModel.exists({ _id: id, orgId });
    if (!exists) {
      throw Errors.notFound('Incident not found', 'INCIDENT_NOT_FOUND');
    }
    const docs = await HypothesisModel.find({ incidentId: id, orgId }).sort({ rank: 1 });
    res.status(200).json({ items: docs.map(toHypothesisDto) });
  });

  router.post(
    '/:id/reinvestigate',
    requireRole(...RESPONDER_ROLES),
    async (req: Request, res: Response) => {
      const orgId = req.auth!.orgId;
      const id = String(req.params['id']);
      const incident = await IncidentModel.findOne({ _id: id, orgId });
      if (!incident) {
        throw Errors.notFound('Incident not found', 'INCIDENT_NOT_FOUND');
      }

      const previousStatus = incident.status;
      incident.status = 'investigating';
      await incident.save();

      const job = await queues.enqueueInvestigation({
        orgId,
        incidentId: id,
        requestedBy: req.auth!.email,
        reason: 'Manual reinvestigation requested',
        triggeredAt: new Date().toISOString(),
      });

      const dto = toIncidentDto(incident);
      emitter?.emitIncidentUpdated(dto, previousStatus, orgId);

      await recordAudit(
        {
          orgId,
          actorId: req.auth!.userId,
          actorRole: req.auth!.role,
          eventType: 'incident.reinvestigate',
          resourceType: 'incident',
          resourceId: id,
          outcome: 'succeeded',
          ip: req.ip,
          requestId: req.requestId,
          metadata: { jobId: job.id },
        },
        logger,
      );

      res.status(202).json({ incident: dto, jobId: job.id });
    },
  );

  router.post(
    '/:id/resolve',
    requireRole(...RESPONDER_ROLES),
    validateRequest({ body: ResolveIncidentRequestSchema }),
    async (req: Request, res: Response) => {
      const orgId = req.auth!.orgId;
      const id = String(req.params['id']);
      const { resolutionSummary } = req.validatedBody as z.infer<typeof ResolveIncidentRequestSchema>;
      const incident = await IncidentModel.findOne({ _id: id, orgId });
      if (!incident) {
        throw Errors.notFound('Incident not found', 'INCIDENT_NOT_FOUND');
      }

      const previousStatus = incident.status;
      incident.status = 'resolved';
      incident.resolvedAt = new Date();
      incident.summary = await redactTextForOrg(orgId, resolutionSummary);
      await incident.save();

      const dto = toIncidentDto(incident);
      emitter?.emitIncidentUpdated(dto, previousStatus, orgId);

      await recordAudit(
        {
          orgId,
          actorId: req.auth!.userId,
          actorRole: req.auth!.role,
          eventType: 'incident.resolve',
          resourceType: 'incident',
          resourceId: id,
          outcome: 'succeeded',
          ip: req.ip,
          requestId: req.requestId,
        },
        logger,
      );

      res.status(200).json({ incident: dto });
    },
  );

  return router;
}
