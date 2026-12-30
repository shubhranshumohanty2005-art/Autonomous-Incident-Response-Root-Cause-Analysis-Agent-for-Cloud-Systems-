import { createHash } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import {
  ConfirmFeedbackKnowledgeResponseSchema,
  RootCauseFeedbackListResponseSchema,
  RootCauseFeedbackSchema,
  SubmitRootCauseFeedbackRequestSchema,
} from '@opspilot/shared';
import mongoose from 'mongoose';
import type { Logger } from 'pino';
import type { z } from 'zod';
import { Errors } from '../../lib/errors.js';
import { RESPONDER_ROLES } from '../../lib/rbac.js';
import { redactTextForOrg } from '../../lib/redaction.js';
import { requireRole } from '../../middleware/auth.js';
import { validateRequest } from '../../middleware/validate.js';
import type { AiServiceBridge } from '../ai/bridge.js';
import { recordAudit } from '../audit/service.js';
import { IncidentModel } from '../incidents/model.js';
import { KnowledgeDocModel } from '../knowledge/model.js';
import { RootCauseFeedbackModel, toRootCauseFeedbackDto } from './model.js';

export function createFeedbackRouter(aiBridge: AiServiceBridge, logger?: Logger): Router {
  const router = Router();

  router.get('/:id/feedback', async (req: Request, res: Response) => {
    const orgId = req.auth!.orgId;
    const incidentId = String(req.params['id']);

    const exists = await IncidentModel.exists({ _id: incidentId, orgId });
    if (!exists) {
      throw Errors.notFound('Incident not found', 'INCIDENT_NOT_FOUND');
    }

    const docs = await RootCauseFeedbackModel.find({ orgId, incidentId }).sort({ createdAt: -1 });
    res.status(200).json(
      RootCauseFeedbackListResponseSchema.parse({
        items: docs.map(toRootCauseFeedbackDto),
      }),
    );
  });

  router.post(
    '/:id/feedback',
    requireRole(...RESPONDER_ROLES),
    validateRequest({ body: SubmitRootCauseFeedbackRequestSchema }),
    async (req: Request, res: Response) => {
      const auth = req.auth!;
      const orgId = auth.orgId;
      const incidentId = String(req.params['id']);
      const body = req.validatedBody as z.infer<typeof SubmitRootCauseFeedbackRequestSchema>;

      const incident = await IncidentModel.findOne({ _id: incidentId, orgId });
      if (!incident) {
        throw Errors.notFound('Incident not found', 'INCIDENT_NOT_FOUND');
      }

      const safeActualRootCause = (await redactTextForOrg(orgId, body.actualRootCause)).slice(
        0,
        500,
      );
      const safeNotes = body.notes
        ? (await redactTextForOrg(orgId, body.notes)).slice(0, 2000)
        : '';
      const safePredicted = incident.rootCause
        ? (await redactTextForOrg(orgId, incident.rootCause)).slice(0, 500)
        : null;

      // Save strictly unconfirmed — NO automatic KB insertion and NO auto-tuning
      const doc = await RootCauseFeedbackModel.create({
        orgId,
        incidentId,
        verdict: body.verdict,
        predictedRootCause: safePredicted,
        actualRootCause: safeActualRootCause,
        notes: safeNotes,
        submittedBy: auth.email,
        confirmedForKnowledge: false,
        confirmedBy: null,
        confirmedAt: null,
        knowledgeDocId: null,
      });

      await recordAudit(
        {
          orgId,
          actorId: auth.userId,
          actorRole: auth.role,
          eventType: 'feedback.submitted',
          resourceType: 'root_cause_feedback',
          resourceId: doc._id.toString(),
          outcome: 'succeeded',
          ip: req.ip,
          requestId: req.requestId,
          metadata: {
            incidentId,
            verdict: body.verdict,
            confirmedForKnowledge: false,
          },
        },
        logger,
      );

      res.status(201).json({
        feedback: RootCauseFeedbackSchema.parse(toRootCauseFeedbackDto(doc)),
      });
    },
  );

  router.post(
    '/:id/feedback/:feedbackId/confirm-knowledge',
    requireRole('approver', 'admin'),
    async (req: Request, res: Response) => {
      const auth = req.auth!;
      const orgId = auth.orgId;
      const incidentId = String(req.params['id']);
      const feedbackId = String(req.params['feedbackId']);

      const incident = await IncidentModel.findOne({ _id: incidentId, orgId });
      if (!incident) {
        throw Errors.notFound('Incident not found', 'INCIDENT_NOT_FOUND');
      }

      const feedback = await RootCauseFeedbackModel.findOne({
        _id: feedbackId,
        orgId,
        incidentId,
      });
      if (!feedback) {
        throw Errors.notFound('Root-cause feedback not found', 'FEEDBACK_NOT_FOUND');
      }

      if (feedback.confirmedForKnowledge) {
        throw Errors.conflict(
          'Feedback has already been confirmed for the knowledge base',
          'FEEDBACK_ALREADY_CONFIRMED',
        );
      }

      const safeTitle = (
        await redactTextForOrg(orgId, `Verified Root Cause: ${incident.title}`)
      ).slice(0, 240);
      const safeActualRootCause = await redactTextForOrg(orgId, feedback.actualRootCause);
      const safeNotes = feedback.notes
        ? await redactTextForOrg(orgId, feedback.notes)
        : '';
      const safePredicted = feedback.predictedRootCause
        ? await redactTextForOrg(orgId, feedback.predictedRootCause)
        : null;

      const markdownContent = [
        `# ${safeTitle}`,
        '',
        `- Incident ID: ${incidentId}`,
        `- Services: ${incident.services.join(', ')}`,
        `- Verdict: ${feedback.verdict}`,
        ...(safePredicted ? [`- Predicted Root Cause: ${safePredicted}`] : []),
        `- Verified Root Cause: ${safeActualRootCause}`,
        ...(safeNotes ? ['', '## Notes', '', safeNotes] : []),
      ].join('\n');

      const knowledgeObjectId = new mongoose.Types.ObjectId();
      const sourcePath = `feedback/${feedbackId}.md`;
      const checksum = createHash('sha256').update(markdownContent, 'utf8').digest('hex');

      const ingestRes = await aiBridge.ingestKnowledge({
        orgId,
        docId: knowledgeObjectId.toString(),
        title: safeTitle,
        ...(incident.services[0] ? { service: incident.services[0] } : {}),
        kind: 'postmortem',
        tags: ['verified-feedback'],
        content: markdownContent,
        requestId: req.requestId,
      });

      if (!ingestRes.ok) {
        throw Errors.badGateway(
          'AI service knowledge ingest endpoint is unreachable or failed',
          'AI_SERVICE_UNAVAILABLE',
        );
      }

      const chunkCount = Math.max(
        0,
        Number.isFinite(ingestRes.data.chunkCount) ? Math.trunc(ingestRes.data.chunkCount) : 1,
      );

      const knowledgeDoc = await KnowledgeDocModel.create({
        _id: knowledgeObjectId,
        orgId,
        title: safeTitle,
        kind: 'postmortem',
        sourcePath,
        services: [...incident.services],
        tags: ['verified-feedback'],
        chunkCount,
        checksum,
        indexedAt: new Date(),
      });

      feedback.confirmedForKnowledge = true;
      feedback.confirmedBy = auth.email;
      feedback.confirmedAt = new Date();
      feedback.knowledgeDocId = knowledgeDoc._id.toString();
      await feedback.save();

      await recordAudit(
        {
          orgId,
          actorId: auth.userId,
          actorRole: auth.role,
          eventType: 'feedback.knowledge.confirmed',
          resourceType: 'root_cause_feedback',
          resourceId: feedbackId,
          outcome: 'succeeded',
          ip: req.ip,
          requestId: req.requestId,
          metadata: {
            incidentId,
            knowledgeDocId: knowledgeDoc._id.toString(),
            chunkCount,
            sourcePath,
          },
        },
        logger,
      );

      res.status(200).json(
        ConfirmFeedbackKnowledgeResponseSchema.parse({
          feedback: toRootCauseFeedbackDto(feedback),
          knowledgeDocId: knowledgeDoc._id.toString(),
          chunkCount,
        }),
      );
    },
  );

  return router;
}
