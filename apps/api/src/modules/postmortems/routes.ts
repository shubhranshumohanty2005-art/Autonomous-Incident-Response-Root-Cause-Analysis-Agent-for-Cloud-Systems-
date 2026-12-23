import { Router, type Request, type Response } from 'express';
import { PaginationQuerySchema, UpdatePostmortemRequestSchema } from '@opspilot/shared';
import type { Postmortem } from '@opspilot/shared';
import type { Logger } from 'pino';
import type { z } from 'zod';
import { Errors } from '../../lib/errors.js';
import { buildPaginatedResult, toSkipLimit } from '../../lib/pagination.js';
import { requireRole } from '../../middleware/auth.js';
import { validateRequest } from '../../middleware/validate.js';
import { recordAudit } from '../audit/service.js';
import { PostmortemModel, toPostmortemDto } from './model.js';

export function formatPostmortemMarkdown(pm: Postmortem): string {
  const lines: string[] = [
    `# ${pm.title}`,
    '',
    `- **Incident ID:** \`${pm.incidentId}\``,
    `- **Status:** ${pm.status}`,
    `- **Updated At:** ${pm.updatedAt}`,
    ...(pm.editedBy ? [`- **Last Edited By:** ${pm.editedBy}`] : []),
    '',
    '## Summary',
    pm.summary,
    '',
    '## Impact',
    pm.impact,
    '',
    '## Root Cause',
    pm.rootCause,
    '',
    '## Timeline',
  ];

  if (pm.timeline.length === 0) {
    lines.push('_No timeline entries recorded._');
  } else {
    for (const entry of pm.timeline) {
      const source = entry.source ? ` (${entry.source})` : '';
      lines.push(`- **${entry.timestamp}** — ${entry.event}${source}`);
    }
  }

  lines.push('', '## Actions Taken');
  if (pm.actionsTaken.length === 0) {
    lines.push('_None recorded._');
  } else {
    for (const action of pm.actionsTaken) {
      lines.push(`- ${action}`);
    }
  }

  lines.push('', '## Follow-Up Items');
  if (pm.followUps.length === 0) {
    lines.push('_No follow-ups recorded._');
  } else {
    lines.push('| Priority | Status | Owner | Title |');
    lines.push('| :--- | :--- | :--- | :--- |');
    for (const item of pm.followUps) {
      lines.push(`| ${item.priority.toUpperCase()} | ${item.status} | ${item.owner} | ${item.title} |`);
    }
  }

  lines.push('', '## Lessons Learned');
  if (pm.lessonsLearned.length === 0) {
    lines.push('_None recorded._');
  } else {
    for (const lesson of pm.lessonsLearned) {
      lines.push(`- ${lesson}`);
    }
  }

  lines.push('', '## Referenced Evidence');
  if (pm.evidenceIds.length === 0) {
    lines.push('_No evidence IDs attached._');
  } else {
    for (const id of pm.evidenceIds) {
      lines.push(`- \`${id}\``);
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
      const { page, limit } = req.validatedQuery as z.infer<typeof PaginationQuerySchema>;
      const { skip } = toSkipLimit(page, limit);
      const [docs, total] = await Promise.all([
        PostmortemModel.find().sort({ updatedAt: -1 }).skip(skip).limit(limit),
        PostmortemModel.countDocuments(),
      ]);
      res.status(200).json(buildPaginatedResult(docs.map(toPostmortemDto), page, limit, total));
    },
  );

  router.get('/:id', async (req: Request, res: Response) => {
    const doc = await PostmortemModel.findById(req.params['id']);
    if (!doc) {
      throw Errors.notFound('Postmortem not found', 'POSTMORTEM_NOT_FOUND');
    }
    res.status(200).json(toPostmortemDto(doc));
  });

  router.patch(
    '/:id',
    requireRole('operator', 'admin'),
    validateRequest({ body: UpdatePostmortemRequestSchema }),
    async (req: Request, res: Response) => {
      const updates = req.validatedBody as z.infer<typeof UpdatePostmortemRequestSchema>;
      const doc = await PostmortemModel.findById(req.params['id']);
      if (!doc) {
        throw Errors.notFound('Postmortem not found', 'POSTMORTEM_NOT_FOUND');
      }

      if (updates.title !== undefined) doc.title = updates.title;
      if (updates.summary !== undefined) doc.summary = updates.summary;
      if (updates.impact !== undefined) doc.impact = updates.impact;
      if (updates.rootCause !== undefined) doc.rootCause = updates.rootCause;
      if (updates.followUps !== undefined) {
        doc.set('followUps', updates.followUps);
      }
      if (updates.lessonsLearned !== undefined) {
        doc.set('lessonsLearned', updates.lessonsLearned);
      }
      if (updates.status !== undefined) doc.status = updates.status;
      doc.editedBy = req.auth!.email;
      await doc.save();

      await recordAudit(
        {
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
    const doc = await PostmortemModel.findById(req.params['id']);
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
