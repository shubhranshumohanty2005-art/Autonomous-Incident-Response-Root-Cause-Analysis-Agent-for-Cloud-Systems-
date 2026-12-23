import { createServer } from 'node:http';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { createLogger } from './config/logger.js';
import { connectMongo, disconnectMongo } from './lib/mongo.js';
import { IoRedisAdapter } from './lib/redis.js';
import { FirebaseAdminVerifier } from './modules/auth/firebase.js';
import { createOtpMailer } from './modules/auth/mailer.js';
import { BullMqQueueManager } from './queues/index.js';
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

  const app = createApp({
    env,
    logger,
    redis,
    queues,
    firebaseVerifier,
    otpMailer,
    socketEmitter: emitter,
  });

  httpServer.on('request', app);

  await new Promise<void>((resolve) => {
    httpServer.listen(env.API_PORT, () => {
      logger.info({ port: env.API_PORT, env: env.NODE_ENV }, 'OpsPilot API listening');
      resolve();
    });
  });

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'Shutting down OpsPilot API gracefully');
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
