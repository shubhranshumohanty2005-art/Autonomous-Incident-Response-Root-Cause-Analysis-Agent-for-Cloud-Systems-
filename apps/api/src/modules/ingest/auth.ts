import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ApiKey } from '@opspilot/shared';
import type { Logger } from 'pino';
import type { AppEnv } from '../../config/env.js';
import { hashWithPepper, hmacSha256Hex, safeEqualHexOrString } from '../../lib/crypto.js';
import { Errors } from '../../lib/errors.js';
import { ApiKeyModel } from '../apikeys/model.js';
import { recordAudit } from '../audit/service.js';

type ApiKeyScope = ApiKey['scopes'][number];

function parseWebhookSignature(
  signatureHeader: string | undefined,
  timestampHeader: string | undefined,
): { timestamp: number; signature: string } | null {
  if (!signatureHeader) return null;

  // Format A: t=1700000000,v1=<hex>
  if (signatureHeader.includes('v1=')) {
    const parts = signatureHeader.split(',').map((p) => p.trim());
    let t: string | undefined;
    let v1: string | undefined;
    for (const part of parts) {
      if (part.startsWith('t=')) t = part.slice(2);
      if (part.startsWith('v1=')) v1 = part.slice(3);
    }
    if (!t || !v1 || !/^\d+$/.test(t)) return null;
    return { timestamp: Number(t), signature: v1.toLowerCase() };
  }

  // Format B: X-OpsPilot-Timestamp + X-OpsPilot-Signature (sha256=<hex> or raw <hex>)
  if (!timestampHeader || !/^\d+$/.test(timestampHeader)) return null;
  const sig = signatureHeader.startsWith('sha256=')
    ? signatureHeader.slice(7)
    : signatureHeader;
  if (!/^[a-f0-9]{64}$/i.test(sig)) return null;
  return { timestamp: Number(timestampHeader), signature: sig.toLowerCase() };
}

export function verifyWebhookHmac(params: {
  secret: string;
  rawBody: Buffer;
  signatureHeader: string | undefined;
  timestampHeader: string | undefined;
  maxSkewSeconds: number;
  nowSeconds?: number;
}): { ok: true; timestamp: number } | { ok: false; code: string; message: string } {
  const parsed = parseWebhookSignature(params.signatureHeader, params.timestampHeader);
  if (!parsed) {
    return {
      ok: false,
      code: 'WEBHOOK_SIGNATURE_MISSING',
      message: 'Missing or malformed webhook signature headers',
    };
  }

  const nowSec = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - parsed.timestamp) > params.maxSkewSeconds) {
    return {
      ok: false,
      code: 'WEBHOOK_SIGNATURE_EXPIRED',
      message: 'Webhook signature timestamp outside allowed replay window',
    };
  }

  const signedPayload = `${parsed.timestamp}.${params.rawBody.toString('utf8')}`;
  const expected = hmacSha256Hex(params.secret, signedPayload);
  if (!safeEqualHexOrString(expected, parsed.signature)) {
    return {
      ok: false,
      code: 'WEBHOOK_SIGNATURE_INVALID',
      message: 'Invalid webhook signature',
    };
  }

  return { ok: true, timestamp: parsed.timestamp };
}

export function computeWebhookSignatureHeader(
  secret: string,
  rawBody: string | Buffer,
  timestampSeconds: number,
): string {
  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const sig = hmacSha256Hex(secret, `${timestampSeconds}.${bodyStr}`);
  return `t=${timestampSeconds},v1=${sig}`;
}

async function authenticateApiKey(
  rawKey: string,
  requiredScope: ApiKeyScope,
  env: Pick<AppEnv, 'SESSION_HMAC_SECRET'>,
) {
  if (!rawKey.startsWith('opsp_') || rawKey.length < 16) {
    throw Errors.unauthorized('Invalid API key', 'INVALID_API_KEY');
  }
  const keyHash = hashWithPepper(env.SESSION_HMAC_SECRET, rawKey);
  const record = await ApiKeyModel.findOne({ keyHash }).lean();
  if (!record) {
    throw Errors.unauthorized('Invalid API key', 'INVALID_API_KEY');
  }
  if (record.revokedAt) {
    throw Errors.unauthorized('API key has been revoked', 'API_KEY_REVOKED');
  }
  if (record.expiresAt && record.expiresAt.getTime() <= Date.now()) {
    throw Errors.unauthorized('API key has expired', 'API_KEY_EXPIRED');
  }
  if (!record.scopes.includes(requiredScope)) {
    throw Errors.forbidden(`API key missing required scope "${requiredScope}"`, 'INSUFFICIENT_SCOPE');
  }

  if (!record.orgId || !record.orgId.trim()) {
    throw Errors.unauthorized('API key is missing tenant scope', 'INVALID_API_KEY');
  }

  // Update lastUsedAt asynchronously without delaying request failure paths
  void ApiKeyModel.updateOne({ _id: record._id }, { $set: { lastUsedAt: new Date() } }).catch(
    () => {},
  );

  return {
    id: record._id.toString(),
    orgId: record.orgId,
    name: record.name,
    prefix: record.prefix,
    scopes: [...record.scopes] as ApiKeyScope[],
  };
}

export function createIngestAuthMiddleware(
  options: {
    env: Pick<
      AppEnv,
      'WEBHOOK_HMAC_SECRET' | 'WEBHOOK_MAX_SKEW_SECONDS' | 'SESSION_HMAC_SECRET' | 'DEFAULT_ORG_ID'
    >;
    requiredScope: ApiKeyScope;
    allowWebhookHmac: boolean;
    logger?: Logger;
  },
): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const apiKeyHeader = req.header('x-api-key');
    const signatureHeader = req.header('x-opspilot-signature');
    const timestampHeader = req.header('x-opspilot-timestamp');

    if (apiKeyHeader) {
      try {
        req.apiKey = await authenticateApiKey(apiKeyHeader, options.requiredScope, options.env);
        req.ingestAuthMethod = 'api_key';
        next();
      } catch (err) {
        await recordAudit(
          {
            actorId: 'api_key:unknown',
            actorRole: 'system',
            eventType: 'ingest.auth',
            resourceType: 'ingest',
            resourceId: options.requiredScope,
            outcome: 'denied',
            ip: req.ip,
            requestId: req.requestId,
          },
          options.logger,
        );
        next(err);
      }
      return;
    }

    if (options.allowWebhookHmac && signatureHeader) {
      const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}), 'utf8');
      const result = verifyWebhookHmac({
        secret: options.env.WEBHOOK_HMAC_SECRET,
        rawBody,
        signatureHeader,
        timestampHeader,
        maxSkewSeconds: options.env.WEBHOOK_MAX_SKEW_SECONDS,
      });
      if (!result.ok) {
        await recordAudit(
          {
            actorId: 'webhook:unknown',
            actorRole: 'system',
            eventType: 'ingest.webhook_verify',
            resourceType: 'ingest',
            resourceId: options.requiredScope,
            outcome: 'denied',
            ip: req.ip,
            requestId: req.requestId,
            metadata: { reason: result.code },
          },
          options.logger,
        );
        next(Errors.unauthorized(result.message, result.code));
        return;
      }
      req.ingestAuthMethod = 'webhook_hmac';
      next();
      return;
    }

    next(
      Errors.unauthorized(
        options.allowWebhookHmac
          ? 'Provide X-API-Key or signed X-OpsPilot-Signature header'
          : 'Provide a valid X-API-Key header',
        'INGEST_AUTH_REQUIRED',
      ),
    );
  };
}
