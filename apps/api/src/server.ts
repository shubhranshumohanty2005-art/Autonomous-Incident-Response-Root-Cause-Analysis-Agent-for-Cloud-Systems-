import { createServer } from 'node:http';
import { Worker } from 'bullmq';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { createLogger } from './config/logger.js';
import { connectMongo, disconnectMongo } from './lib/mongo.js';
import { IoRedisAdapter } from './lib/redis.js';
import { HttpExecutorClient } from './modules/actions/executorClient.js';
import { ActionModel } from './modules/actions/model.js';
import { deriveActionBindingVersions } from './modules/actions/service.js';
import { AiServiceBridge } from './modules/ai/bridge.js';
import { AlertModel } from './modules/alerts/model.js';
import { FirebaseAdminVerifier } from './modules/auth/firebase.js';
import { createOtpMailer } from './modules/auth/mailer.js';
import {
  createNotificationMailer,
  NotificationService,
} from './modules/notifications/service.js';
import type { TypedActionParams } from '@opspilot/shared';
import { BullMqQueueManager, executeWithDlqFallback } from './queues/index.js';
import {
  QUEUE_NAMES,
  type AlertJobPayload,
  type InvestigationJobPayload,
  type RemediationJobPayload,
} from './queues/types.js';
import { attachSocketServer } from './sockets/index.js';

async function main(): Promise<void> {
  // Validates ALL env vars and hard-fails if NODE_ENV=production and OTP_EMAIL_TRANSPORT=console
  const env = loadEnv();
  const logger = createLogger(env);

  const redis = new IoRedisAdapter(env.REDIS_URL);
  await redis.connect();
  await connectMongo(env.MONGO_URI);

  const queues = new BullMqQueueManager(env.REDIS_URL);
  const firebaseVerifier = new FirebaseAdminVerifier(env);
  const otpMailer = createOtpMailer(env, logger);
  const notificationMailer = createNotificationMailer(env, logger);
  const notificationService = new NotificationService(env, redis, notificationMailer, logger);

  const httpServer = createServer();
  const { io, emitter } = attachSocketServer(httpServer, env, redis, logger);
  const aiBridge = new AiServiceBridge(env, emitter, logger, notificationService);
  const executorClient = env.EXECUTOR_SERVICE_TOKEN
    ? new HttpExecutorClient(env, logger)
    : undefined;

  // Start real BullMQ background workers with bounded retries & DLQ routing
  const connection = { url: env.REDIS_URL, maxRetriesPerRequest: null as null };
  const alertsWorker = new Worker<AlertJobPayload>(
    QUEUE_NAMES.ALERTS,
    async (job) => {
      await executeWithDlqFallback(String(job.id ?? ''), job.name, job.data, job.attemptsMade, {
        queueName: QUEUE_NAMES.ALERTS,
        maxAttempts: 3,
        dlq: queues,
        logger,
        processor: async (payload) => {
          if (payload.kind !== 'alert' || !payload.orgId) return;
          const alert = await AlertModel.findOne({ _id: payload.recordId, orgId: payload.orgId });
          if (alert?.incidentId) {
            await queues.enqueueInvestigation({
              orgId: payload.orgId,
              incidentId: alert.incidentId,
              requestedBy: 'alert-correlator',
              reason: `Automated triage triggered by alert ${payload.recordId}`,
              triggeredAt: new Date().toISOString(),
            });
          }
        },
      });
    },
    { connection, concurrency: 2 },
  );

  const investigationsWorker = new Worker<InvestigationJobPayload>(
    QUEUE_NAMES.INVESTIGATIONS,
    async (job) => {
      await executeWithDlqFallback(String(job.id ?? ''), job.name, job.data, job.attemptsMade, {
        queueName: QUEUE_NAMES.INVESTIGATIONS,
        maxAttempts: 3,
        dlq: queues,
        logger,
        processor: async (payload) => {
          if (!payload.orgId) return;
          await aiBridge.runInvestigation({
            orgId: payload.orgId,
            incidentId: payload.incidentId,
          });
        },
      });
    },
    { connection, concurrency: 2 },
  );

  const remediationsWorker = new Worker<RemediationJobPayload>(
    QUEUE_NAMES.REMEDIATIONS,
    async (job) => {
      await executeWithDlqFallback(String(job.id ?? ''), job.name, job.data, job.attemptsMade, {
        queueName: QUEUE_NAMES.REMEDIATIONS,
        maxAttempts: 2,
        dlq: queues,
        logger,
        processor: async (payload) => {
          if (!payload.orgId || !payload.actionHash || !payload.idempotencyKey) {
            logger.warn(
              { actionId: payload.actionId, orgId: payload.orgId },
              'Remediation job missing required orgId/actionHash/idempotencyKey; refusing dispatch',
            );
            return;
          }
          const actionDoc = await ActionModel.findOne({
            _id: payload.actionId,
            orgId: payload.orgId,
          });
          if (!actionDoc) {
            logger.warn({ actionId: payload.actionId, orgId: payload.orgId }, 'Remediation job target action not found');
            return;
          }
          // Skip if already reconciled synchronously by approveAction
          if (actionDoc.status !== 'approved') {
            return;
          }
          if (!executorClient) {
            logger.warn(
              { orgId: payload.orgId, actionId: payload.actionId },
              'Executor client not configured; remediation worker cannot dispatch',
            );
            return;
          }
          const binding = deriveActionBindingVersions({
            type: actionDoc.type,
            params: actionDoc.params,
          } as TypedActionParams);
          const execResult = await executorClient.execute({
            orgId: payload.orgId,
            actionId: actionDoc._id.toString(),
            incidentId: actionDoc.incidentId,
            actionType: actionDoc.type,
            targetService: binding.targetService,
            params: actionDoc.params as Record<string, unknown>,
            currentVersion: actionDoc.currentVersion ?? binding.currentVersion,
            targetVersion: actionDoc.targetVersion ?? binding.targetVersion,
            actionHash: payload.actionHash,
            idempotencyKey: payload.idempotencyKey,
            approvalStatus: 'approved',
            approvedBy: payload.approvedBy,
            expiresAt: actionDoc.expiresAt.toISOString(),
          });
          if (execResult.executedAt) actionDoc.executedAt = new Date(execResult.executedAt);
          if (execResult.verifiedAt) actionDoc.verifiedAt = new Date(execResult.verifiedAt);
          actionDoc.verificationSummary = execResult.summary;
          if (execResult.status === 'verified') {
            actionDoc.status = 'verified';
          } else if (execResult.status === 'unrecovered') {
            actionDoc.status = 'unrecovered';
          } else if (execResult.status === 'failed' || execResult.status === 'cancelled') {
            actionDoc.status = 'failed';
          }
          await actionDoc.save();
        },
      });
    },
    { connection, concurrency: 1 },
  );

  const app = createApp({
    env,
    logger,
    redis,
    queues,
    firebaseVerifier,
    otpMailer,
    notificationMailer,
    notificationService,
    socketEmitter: emitter,
    executorClient,
    aiBridge,
  });

  httpServer.on('request', app);

  await new Promise<void>((resolve) => {
    httpServer.listen(env.API_PORT, () => {
      logger.info(
        { port: env.API_PORT, env: env.NODE_ENV, workers: ['alerts', 'investigations', 'remediations'] },
        'OpsPilot API + BullMQ workers listening',
      );
      resolve();
    });
  });

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'Shutting down OpsPilot API gracefully');
    await Promise.allSettled([
      alertsWorker.close(),
      investigationsWorker.close(),
      remediationsWorker.close(),
    ]);
    await new Promise<void>((resolve) => {
      io.close(() => resolve());
    });
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
    await Promise.allSettled([queues.close(), redis.quit(), disconnectMongo()]);
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

main().catch((err) => {
  console.error('Fatal startup error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
