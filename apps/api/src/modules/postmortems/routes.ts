import { Router, type Request, type Response } from 'express';
import { PaginationQuerySchema, UpdatePostmortemRequestSchema } from '@opspilot/shared';
import type { Postmortem } from '@opspilot/shared';
import type { Logger } from 'pino';
import type { z } from 'zod';
import { Errors } from '../../lib/errors.js';
import { buildPaginatedResult, toSkipLimit } from '../../lib/pagination.js';
import { RESPONDER_ROLES } from '../../lib/rbac.js';
import { redactTextForOrg, sanitizeMarkdownText } from '../../lib/redaction.js';
import { requireRole } from '../../middleware/auth.js';
import { validateRequest } from '../../middleware/validate.js';
import { recordAudit } from '../audit/service.js';
import { PostmortemModel, toPostmortemDto } from './model.js';

export function formatPostmortemMarkdown(pm: Postmortem): string {
  const s = (text: string) => sanitizeMarkdownText(text);
  const sLine = (text: string) => sanitizeMarkdownText(text, { singleLine: true });

  const lines: string[] = [
    `# ${sLine(pm.title)}`,
    '',
    `- **Incident ID:** \`${sLine(pm.incidentId)}\``,
    `- **Status:** ${sLine(pm.status)}`,
    `- **Updated At:** ${sLine(pm.updatedAt)}`,
    ...(pm.editedBy ? [`- **Last Edited By:** ${sLine(pm.editedBy)}`] : []),
    '',
    '## Summary',
    s(pm.summary),
    '',
    '## Impact',
    s(pm.impact),
    '',
    '## Root Cause',
    s(pm.rootCause),
    '',
    '## Timeline',
  ];

  if (pm.timeline.length === 0) {
    lines.push('_No timeline entries recorded._');
  } else {
    for (const entry of pm.timeline) {
      const source = entry.source ? ` (${sLine(entry.source)})` : '';
      lines.push(`- **${sLine(entry.timestamp)}** — ${sLine(entry.event)}${source}`);
    }
  }

  lines.push('', '## Actions Taken');
  if (pm.actionsTaken.length === 0) {
    lines.push('_None recorded._');
  } else {
    for (const action of pm.actionsTaken) {
      lines.push(`- ${sLine(action)}`);
    }
  }

  lines.push('', '## Follow-Up Items');
  if (pm.followUps.length === 0) {
    lines.push('_No follow-ups recorded._');
  } else {
    lines.push('| Priority | Status | Owner | Title |');
    lines.push('| :--- | :--- | :--- | :--- |');
    for (const item of pm.followUps) {
      lines.push(
        `| ${sLine(item.priority.toUpperCase())} | ${sLine(item.status)} | ${sLine(item.owner)} | ${sLine(item.title)} |`,
      );
    }
  }

  lines.push('', '## Lessons Learned');
  if (pm.lessonsLearned.length === 0) {
    lines.push('_None recorded._');
  } else {
    for (const lesson of pm.lessonsLearned) {
      lines.push(`- ${sLine(lesson)}`);
    }
  }

  lines.push('', '## Referenced Evidence');
  if (pm.evidenceIds.length === 0) {
    lines.push('_No evidence IDs attached._');
  } else {
    for (const id of pm.evidenceIds) {
      lines.push(`- \`${sLine(id)}\``);
    }
  }

  lines.push('');
  return lines.join('\n');
}

export function createPostmortemsRouter(logger?: Logger): Router {
  const router = Router();

  router.get(
    '/',
    validateRequest({ query: PaginationQuerySchema }),
    async (req: Request, res: Response) => {
      const orgId = req.auth!.orgId;
      const { page, limit } = req.validatedQuery as z.infer<typeof PaginationQuerySchema>;
      const { skip } = toSkipLimit(page, limit);
      const [docs, total] = await Promise.all([
        PostmortemModel.find({ orgId }).sort({ updatedAt: -1 }).skip(skip).limit(limit),
        PostmortemModel.countDocuments({ orgId }),
      ]);
      res.status(200).json(buildPaginatedResult(docs.map(toPostmortemDto), page, limit, total));
    },
  );

  router.get('/:id', async (req: Request, res: Response) => {
    const doc = await PostmortemModel.findOne({ _id: req.params['id'], orgId: req.auth!.orgId });
    if (!doc) {
      throw Errors.notFound('Postmortem not found', 'POSTMORTEM_NOT_FOUND');
    }
    res.status(200).json(toPostmortemDto(doc));
  });

  router.patch(
    '/:id',
    requireRole(...RESPONDER_ROLES),
    validateRequest({ body: UpdatePostmortemRequestSchema }),
    async (req: Request, res: Response) => {
      const orgId = req.auth!.orgId;
      const updates = req.validatedBody as z.infer<typeof UpdatePostmortemRequestSchema>;
      const doc = await PostmortemModel.findOne({ _id: req.params['id'], orgId });
      if (!doc) {
        throw Errors.notFound('Postmortem not found', 'POSTMORTEM_NOT_FOUND');
      }

      if (updates.title !== undefined) doc.title = await redactTextForOrg(orgId, updates.title);
      if (updates.summary !== undefined) doc.summary = await redactTextForOrg(orgId, updates.summary);
      if (updates.impact !== undefined) doc.impact = await redactTextForOrg(orgId, updates.impact);
      if (updates.rootCause !== undefined) doc.rootCause = await redactTextForOrg(orgId, updates.rootCause);
      if (updates.followUps !== undefined) {
        doc.set('followUps', updates.followUps);
      }
      if (updates.lessonsLearned !== undefined) {
        const redactedLessons = await Promise.all(
          updates.lessonsLearned.map((l) => redactTextForOrg(orgId, l)),
        );
        doc.set('lessonsLearned', redactedLessons);
      }
      if (updates.status !== undefined) doc.status = updates.status;
      doc.editedBy = req.auth!.email;
      await doc.save();

      await recordAudit(
        {
          orgId,
          actorId: req.auth!.userId,
          actorRole: req.auth!.role,
          eventType: 'postmortem.updated',
          resourceType: 'postmortem',
          resourceId: doc._id.toString(),
          outcome: 'succeeded',
          ip: req.ip,
          requestId: req.requestId,
          metadata: { status: doc.status },
        },
        logger,
      );

      res.status(200).json(toPostmortemDto(doc));
    },
  );

  router.get('/:id/export', async (req: Request, res: Response) => {
    const doc = await PostmortemModel.findOne({ _id: req.params['id'], orgId: req.auth!.orgId });
    if (!doc) {
      throw Errors.notFound('Postmortem not found', 'POSTMORTEM_NOT_FOUND');
    }
    const dto = toPostmortemDto(doc);
    const markdown = formatPostmortemMarkdown(dto);
    const safeFileName = `postmortem-${dto.incidentId.replace(/[^a-zA-Z0-9_-]/g, '')}.md`;
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    res.status(200).send(markdown);
  });

  return router;
}
