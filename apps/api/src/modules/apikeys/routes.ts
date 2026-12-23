import { Router, type Request, type Response } from 'express';
import {
  CreateApiKeyRequestSchema,
  CreateApiKeyResponseSchema,
  PaginationQuerySchema,
} from '@opspilot/shared';
import type { Logger } from 'pino';
import type { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { generateApiKey } from '../../lib/crypto.js';
import { Errors } from '../../lib/errors.js';
import { buildPaginatedResult, toSkipLimit } from '../../lib/pagination.js';
import { requireRole } from '../../middleware/auth.js';
import { validateRequest } from '../../middleware/validate.js';
import { recordAudit } from '../audit/service.js';
import { ApiKeyModel, toApiKeyDto } from './model.js';

export function createApiKeysRouter(
  env: Pick<AppEnv, 'SESSION_HMAC_SECRET'>,
  logger?: Logger,
): Router {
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
        ApiKeyModel.find({ orgId }).sort({ createdAt: -1 }).skip(skip).limit(limit),
        ApiKeyModel.countDocuments({ orgId }),
      ]);
      res.status(200).json(buildPaginatedResult(docs.map(toApiKeyDto), page, limit, total));
    },
  );

  router.post(
    '/',
    validateRequest({ body: CreateApiKeyRequestSchema }),
    async (req: Request, res: Response) => {
      const orgId = req.auth!.orgId;
      const body = req.validatedBody as z.infer<typeof CreateApiKeyRequestSchema>;
      const { plaintextKey, prefix, keyHash } = generateApiKey(env.SESSION_HMAC_SECRET);

      const doc = await ApiKeyModel.create({
        orgId,
        name: body.name,
        prefix,
        keyHash,
        scopes: body.scopes,
        createdBy: req.auth!.userId,
        expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
        revokedAt: null,
        lastUsedAt: null,
        createdAt: new Date(),
      });

      await recordAudit(
        {
          orgId,
          actorId: req.auth!.userId,
          actorRole: req.auth!.role,
          eventType: 'api_key.created',
          resourceType: 'api_key',
          resourceId: doc._id.toString(),
          outcome: 'succeeded',
          ip: req.ip,
          requestId: req.requestId,
          metadata: { prefix, scopes: body.scopes },
        },
        logger,
      );

      res.status(201).json(
        CreateApiKeyResponseSchema.parse({
          apiKey: toApiKeyDto(doc),
          plaintextKey,
        }),
      );
    },
  );

  router.delete('/:id', async (req: Request, res: Response) => {
    const orgId = req.auth!.orgId;
    const doc = await ApiKeyModel.findOne({ _id: req.params['id'], orgId });
    if (!doc) {
      throw Errors.notFound('API key not found', 'API_KEY_NOT_FOUND');
    }
    if (!doc.revokedAt) {
      doc.revokedAt = new Date();
      await doc.save();
    }

    await recordAudit(
      {
        orgId,
        actorId: req.auth!.userId,
        actorRole: req.auth!.role,
        eventType: 'api_key.revoked',
        resourceType: 'api_key',
        resourceId: doc._id.toString(),
        outcome: 'succeeded',
        ip: req.ip,
        requestId: req.requestId,
        metadata: { prefix: doc.prefix },
      },
      logger,
    );

    res.status(200).json({ apiKey: toApiKeyDto(doc) });
  });

  return router;
}
