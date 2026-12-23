import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { ChatHistoryResponseSchema, SendChatMessageRequestSchema } from '@opspilot/shared';
import type { z } from 'zod';
import { redactTextForOrg } from '../../lib/redaction.js';
import { validateRequest } from '../../middleware/validate.js';
import type { SocketEmitter } from '../../sockets/emitter.js';
import type { AiServiceBridge } from '../ai/bridge.js';
import { ChatMessageModel, toChatMessageDto } from './model.js';

export function createChatRouter(
  emitter?: SocketEmitter,
  aiBridge?: AiServiceBridge,
): Router {
  const router = Router();

  router.post(
    '/',
    validateRequest({ body: SendChatMessageRequestSchema }),
    async (req: Request, res: Response) => {
      const orgId = req.auth!.orgId;
      const body = req.validatedBody as z.infer<typeof SendChatMessageRequestSchema>;
      const sessionId = body.sessionId ?? `chat-${randomUUID()}`;

      // Redact secrets & PII before persisting user message or forwarding to AI service
      const safeUserMessage = await redactTextForOrg(orgId, body.message);

      await ChatMessageModel.create({
        orgId,
        sessionId,
        incidentId: body.incidentId ?? null,
        role: 'user',
        content: safeUserMessage,
        citations: [],
        evidenceIds: [],
        timezone: body.timezone,
        createdAt: new Date(),
      });

      const aiResult = aiBridge
        ? await aiBridge.sendChat({
            orgId,
            sessionId,
            incidentId: body.incidentId ?? null,
            message: safeUserMessage,
            timezone: body.timezone,
            requestId: req.requestId,
          })
        : null;

      const assistantReply = aiResult
        ? await redactTextForOrg(orgId, aiResult.reply)
        : 'AI investigation chat service is currently unavailable. Your question has been recorded safely (read-only mode).';
      const citations = aiResult?.citations ?? [];
      const evidenceIds = aiResult?.evidenceIds ?? [];

      const assistantDoc = await ChatMessageModel.create({
        orgId,
        sessionId,
        incidentId: body.incidentId ?? null,
        role: 'assistant',
        content: assistantReply,
        citations,
        evidenceIds,
        provider: aiResult?.provider ?? 'recorded',
        model: aiResult?.model ?? 'unavailable-fallback',
        tokens: aiResult?.tokens ?? 0,
        timezone: body.timezone,
        createdAt: new Date(),
      });

      const messageId = assistantDoc._id.toString();
      emitter?.emitChatToken({
        orgId,
        sessionId,
        messageId,
        delta: assistantReply,
        done: true,
        citations,
        evidenceIds,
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
    const orgId = req.auth!.orgId;
    const sessionId = String(req.params['sessionId']);
    const docs = await ChatMessageModel.find({ orgId, sessionId }).sort({ createdAt: 1 });
    res.status(200).json(
      ChatHistoryResponseSchema.parse({
        sessionId,
        messages: docs.map(toChatMessageDto),
      }),
    );
  });

  return router;
}
