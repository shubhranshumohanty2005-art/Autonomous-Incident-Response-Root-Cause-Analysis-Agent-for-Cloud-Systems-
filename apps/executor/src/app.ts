import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import pino, { type Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import { z } from 'zod';
import {
  ActionTypeSchema,
  computeActionBindingHash,
  FeatureFlagParamsSchema,
  HealthProbeSchema,
  IsoDateStringSchema,
  RestartParamsSchema,
  RollbackParamsSchema,
  ScaleParamsSchema,
} from '@opspilot/shared';
import type { ExecutorEnv } from './config/env.js';
import { HttpDemoControlClient, type ControlClient } from './lib/controlClient.js';
import { extractBearerToken, safeEqual } from './lib/crypto.js';
import {
  InMemoryIdempotencyStore,
  InMemoryServiceLockManager,
  type IdempotencyStore,
  type ServiceLockManager,
} from './lib/locks.js';
import { PrometheusRecoveryVerifier, type RecoveryVerifier } from './lib/verifier.js';

const ExecuteRequestSchema = z
  .object({
    orgId: z.string().min(1).max(128),
    actionId: z.string().min(1).max(128),
    incidentId: z.string().min(1).max(128),
    actionType: ActionTypeSchema,
    targetService: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-z0-9-]+$/),
    params: z.record(z.string(), z.unknown()),
    currentVersion: z.string().min(1).max(128),
    targetVersion: z.string().min(1).max(128),
    actionHash: z.string().min(32).max(128),
    idempotencyKey: z.string().min(4).max(128),
    approvalStatus: z.literal('approved'),
    approvedBy: z.string().min(1).max(160),
    expiresAt: IsoDateStringSchema,
  })
  .strict();

function validateAndCanonicalizeParams(
  actionType: z.infer<typeof ActionTypeSchema>,
  params: Record<string, unknown>,
): { ok: true; canonical: string; parsed: Record<string, unknown> } | { ok: false; message: string } {
  switch (actionType) {
    case 'restart': {
      const p = RestartParamsSchema.safeParse(params);
      if (!p.success) return { ok: false, message: 'Invalid restart parameters' };
      return {
        ok: true,
        parsed: p.data,
        canonical: JSON.stringify({ service: p.data.service, reason: p.data.reason }),
      };
    }
    case 'rollback': {
      const p = RollbackParamsSchema.safeParse(params);
      if (!p.success) return { ok: false, message: 'Invalid rollback parameters' };
      return {
        ok: true,
        parsed: p.data,
        canonical: JSON.stringify({
          service: p.data.service,
          currentSha: p.data.currentSha ?? 'current',
          targetSha: p.data.targetSha,
        }),
      };
    }
    case 'scale': {
      const p = ScaleParamsSchema.safeParse(params);
      if (!p.success) return { ok: false, message: 'Invalid scale parameters' };
      return {
        ok: true,
        parsed: p.data,
        canonical: JSON.stringify({
          service: p.data.service,
          currentReplicas: p.data.currentReplicas ?? 1,
          targetReplicas: p.data.targetReplicas,
        }),
      };
    }
    case 'feature_flag': {
      const p = FeatureFlagParamsSchema.safeParse(params);
      if (!p.success) return { ok: false, message: 'Invalid feature_flag parameters' };
      return {
        ok: true,
        parsed: p.data,
        canonical: JSON.stringify({
          service: p.data.service,
          flagKey: p.data.flagKey,
          enabled: p.data.enabled,
        }),
      };
    }
  }
}

export interface ExecutorAppDependencies {
  env: ExecutorEnv;
  logger?: Logger;
  controlClient?: ControlClient;
  verifier?: RecoveryVerifier;
  idempotencyStore?: IdempotencyStore;
  lockManager?: ServiceLockManager;
  nowMs?: () => number;
}

export function createExecutorApp(deps: ExecutorAppDependencies): Express {
  const {
    env,
    logger = pino({
      level: env.LOG_LEVEL,
      base: { service: 'opspilot-executor', env: env.NODE_ENV },
      redact: {
        paths: ['req.headers.authorization', '*.token', '*.DEMO_CONTROL_TOKEN', '*.EXECUTOR_SERVICE_TOKEN'],
        censor: '[REDACTED]',
      },
    }),
    controlClient = new HttpDemoControlClient(env),
    verifier = new PrometheusRecoveryVerifier(env),
    idempotencyStore = new InMemoryIdempotencyStore(),
    lockManager = new InMemoryServiceLockManager(),
    nowMs = () => Date.now(),
  } = deps;

  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(pinoHttp({ logger }));
  app.use(express.json({ limit: '128kb' }));

  app.get('/health/live', (_req: Request, res: Response) => {
    res.status(200).json(
      HealthProbeSchema.parse({
        status: 'ok',
        service: 'opspilot-executor',
        version: '0.1.0',
        timestamp: new Date(nowMs()).toISOString(),
      }),
    );
  });

  app.get('/health/ready', (_req: Request, res: Response) => {
    const tokenReady = Boolean(env.EXECUTOR_SERVICE_TOKEN);
    res.status(tokenReady ? 200 : 503).json(
      HealthProbeSchema.parse({
        status: tokenReady ? 'ok' : 'degraded',
        service: 'opspilot-executor',
        version: '0.1.0',
        timestamp: new Date(nowMs()).toISOString(),
        checks: {
          executorToken: tokenReady ? 'up' : 'down',
        },
      }),
    );
  });

  const requireExecutorAuth = (req: Request, res: Response, next: NextFunction): void => {
    const token = extractBearerToken(req.header('authorization'));
    if (!token || !safeEqual(token, env.EXECUTOR_SERVICE_TOKEN)) {
      res.status(401).json({
        status: 'failed',
        reasonCode: 'UNAUTHORIZED',
        summary: 'Valid EXECUTOR_SERVICE_TOKEN bearer authentication is required',
      });
      return;
    }
    next();
  };

  app.post('/execute', requireExecutorAuth, async (req: Request, res: Response) => {
    // 1. Strict schema & allow-list validation (rejects unknown action types / shell params)
    const parsed = ExecuteRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        status: 'failed',
        reasonCode: 'INVALID_ALLOWLIST_PAYLOAD',
        summary: 'Request rejected by strict remediation allow-list schema',
      });
      return;
    }

    const payload = parsed.data;
    const paramCheck = validateAndCanonicalizeParams(payload.actionType, payload.params);
    if (!paramCheck.ok) {
      res.status(400).json({
        status: 'failed',
        reasonCode: 'INVALID_ACTION_PARAMS',
        summary: paramCheck.message,
      });
      return;
    }

    // 2. Re-check approval expiry
    if (new Date(payload.expiresAt).getTime() <= nowMs()) {
      res.status(409).json({
        status: 'cancelled',
        reasonCode: 'ACTION_EXPIRED',
        summary: 'Approval expired before execution could begin',
      });
      return;
    }

    // 3. Re-check cryptographic actionHash binding
    const expectedHash = computeActionBindingHash({
      orgId: payload.orgId,
      actionType: payload.actionType,
      targetService: payload.targetService,
      currentVersion: payload.currentVersion,
      targetVersion: payload.targetVersion,
      paramsCanonical: paramCheck.canonical,
    });
    if (!safeEqual(expectedHash, payload.actionHash)) {
      res.status(409).json({
        status: 'cancelled',
        reasonCode: 'ACTION_HASH_MISMATCH',
        summary: 'Cryptographic action binding hash mismatch; execution aborted',
      });
      return;
    }

    // 4. Idempotency check (double-click / retry executes strictly ONCE)
    const idemKey = `${payload.orgId}:${payload.idempotencyKey}`;
    const existing = await idempotencyStore.get(idemKey);
    if (existing) {
      res.status(200).json({
        ...existing,
        deduplicated: true,
      });
      return;
    }

    // 5. Per-(orgId, service) exclusive distributed lock
    const lockKey = `lock:${payload.orgId}:${payload.targetService}`;
    const acquired = await lockManager.acquire(lockKey, env.LOCK_TTL_SECONDS);
    if (!acquired) {
      res.status(409).json({
        status: 'cancelled',
        reasonCode: 'SERVICE_LOCKED',
        summary: `Another remediation is currently in progress for "${payload.targetService}"`,
      });
      return;
    }

    try {
      // 6. Re-check live version/replica drift — cancel immediately if drifted!
      if (payload.actionType === 'rollback' || payload.actionType === 'scale') {
        const liveVersion = await controlClient.getCurrentVersion(
          payload.targetService,
          payload.actionType,
        );
        if (liveVersion !== null && liveVersion !== payload.currentVersion) {
          const driftRecord = {
            status: 'cancelled' as const,
            reasonCode: 'VERSION_DRIFT',
            summary: `Cancelled due to version drift on "${payload.targetService}": expected "${payload.currentVersion}", observed "${liveVersion}"`,
          };
          await idempotencyStore.set(idemKey, driftRecord, env.IDEMPOTENCY_TTL_SECONDS);
          res.status(409).json(driftRecord);
          return;
        }
      }

      // 7. Execute ONLY the single allow-listed action — NEVER automatically retry a different action on failure!
      const executedAt = new Date(nowMs()).toISOString();
      const execResult = await controlClient.executeAllowListed({
        actionType: payload.actionType,
        targetService: payload.targetService,
        params: paramCheck.parsed,
        targetVersion: payload.targetVersion,
      });

      if (!execResult.ok) {
        const failedRecord = {
          status: 'failed' as const,
          executedAt,
          reasonCode: execResult.reasonCode ?? 'EXECUTION_FAILED',
          summary: execResult.summary,
        };
        await idempotencyStore.set(idemKey, failedRecord, env.IDEMPOTENCY_TTL_SECONDS);
        logger.warn(
          { orgId: payload.orgId, actionId: payload.actionId, service: payload.targetService, reasonCode: failedRecord.reasonCode },
          'Remediation execution failed; no automatic retry of alternative action performed',
        );
        res.status(502).json(failedRecord);
        return;
      }

      // 8. Verify recovery via Prometheus health/metric callback
      const verification = await verifier.verifyRecovery(payload.targetService);
      const verifiedAt = new Date(nowMs()).toISOString();

      const finalRecord = {
        status: verification.recovered ? ('verified' as const) : ('unrecovered' as const),
        executedAt,
        verifiedAt,
        summary: `${execResult.summary}. ${verification.summary}`,
        ...(verification.recovered ? {} : { reasonCode: 'RECOVERY_NOT_CONFIRMED' }),
      };

      await idempotencyStore.set(idemKey, finalRecord, env.IDEMPOTENCY_TTL_SECONDS);
      res.status(200).json({ ...finalRecord, deduplicated: false });
    } finally {
      await lockManager.release(lockKey);
    }
  });

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ status: 'failed', reasonCode: 'NOT_FOUND', summary: 'Route not found' });
  });

  return app;
}
