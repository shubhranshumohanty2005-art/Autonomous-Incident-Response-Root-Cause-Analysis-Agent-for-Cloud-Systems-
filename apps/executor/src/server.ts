import pino from 'pino';
import { createExecutorApp } from './app.js';
import { loadExecutorEnv } from './config/env.js';

async function main(): Promise<void> {
  const env = loadExecutorEnv();
  const logger = pino({
    level: env.LOG_LEVEL,
    base: { service: 'opspilot-executor', env: env.NODE_ENV },
    redact: {
      paths: ['req.headers.authorization', '*.token', '*.DEMO_CONTROL_TOKEN', '*.EXECUTOR_SERVICE_TOKEN'],
      censor: '[REDACTED]',
    },
  });

  const app = createExecutorApp({ env, logger });
  const server = app.listen(env.EXECUTOR_PORT, () => {
    logger.info({ port: env.EXECUTOR_PORT, env: env.NODE_ENV }, 'OpsPilot Executor listening');
  });

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'Shutting down OpsPilot Executor');
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Fatal executor startup error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
