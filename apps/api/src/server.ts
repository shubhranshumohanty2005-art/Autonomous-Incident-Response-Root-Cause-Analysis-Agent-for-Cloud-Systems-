import { createServer } from 'node:http';
import { Worker } from 'bullmq';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { createLogger } from './config/logger.js';
import { connectMongo, disconnectMongo } from './lib/mongo.js';
import { IoRedisAdapter } from './lib/redis.js';
import { AiServiceBridge } from './modules/ai/bridge.js';
import { AlertModel } from './modules/alerts/model.js';
import { FirebaseAdminVerifier } from './modules/auth/firebase.js';
import { createOtpMailer } from './modules/auth/mailer.js';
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

  const httpServer = createServer();
  const { io, emitter } = attachSocketServer(httpServer, env, redis, logger);
  const aiBridge = new AiServiceBridge(env, emitter, logger);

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
          logger.info(
            { orgId: payload.orgId, actionId: payload.actionId, type: payload.type },
            'Remediation job acknowledged by background worker (execution guarded by executor)',
          );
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
    socketEmitter: emitter,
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
