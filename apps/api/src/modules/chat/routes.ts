import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { ChatHistoryResponseSchema, SendChatMessageRequestSchema } from '@opspilot/shared';
import type { z } from 'zod';
import { validateRequest } from '../../middleware/validate.js';
import type { SocketEmitter } from '../../sockets/emitter.js';
import { ChatMessageModel, toChatMessageDto } from './model.js';

export function createChatRouter(emitter?: SocketEmitter): Router {
  const router = Router();

  router.post(
    '/',
    validateRequest({ body: SendChatMessageRequestSchema }),
    async (req: Request, res: Response) => {
      const body = req.validatedBody as z.infer<typeof SendChatMessageRequestSchema>;
      const sessionId = body.sessionId ?? `chat-${randomUUID()}`;

      await ChatMessageModel.create({
        sessionId,
        incidentId: body.incidentId ?? null,
        role: 'user',
        content: body.message,
        citations: [],
        evidenceIds: [],
        timezone: body.timezone,
        createdAt: new Date(),
      });

      const assistantReply =
        'AI investigation chat engine is not yet connected in Wave 1. Your question has been recorded safely (read-only mode).';

      const assistantDoc = await ChatMessageModel.create({
        sessionId,
        incidentId: body.incidentId ?? null,
        role: 'assistant',
        content: assistantReply,
        citations: [],
        evidenceIds: [],
        provider: 'recorded',
        model: 'wave1-stub',
        tokens: 0,
        timezone: body.timezone,
        createdAt: new Date(),
      });

      const messageId = assistantDoc._id.toString();
      emitter?.emitChatToken({
        sessionId,
        messageId,
        delta: assistantReply,
        done: true,
        citations: [],
        evidenceIds: [],
        userId: req.auth?.userId,
      });

      res.status(200).json({
        sessionId,
        messageId,
        status: 'streaming',
      });
    },
  );

  router.get('/:sessionId', async (req: Request, res: Response) => {
    const sessionId = String(req.params['sessionId']);
    const docs = await ChatMessageModel.find({ sessionId }).sort({ createdAt: 1 });
    res.status(200).json(
      ChatHistoryResponseSchema.parse({
        sessionId,
        messages: docs.map(toChatMessageDto),
      }),
    );
  });

  return router;
}
