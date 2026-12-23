import pino, { type Logger } from 'pino';
import type { AppEnv } from './env.js';

export function createLogger(env: Pick<AppEnv, 'LOG_LEVEL' | 'NODE_ENV'>): Logger {
  return pino({
    level: env.LOG_LEVEL,
    base: { service: 'opspilot-api', env: env.NODE_ENV },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-api-key"]',
        'req.headers["x-opspilot-signature"]',
        'req.headers["x-csrf-token"]',
        'res.headers["set-cookie"]',
        '*.password',
        '*.idToken',
        '*.code',
        '*.plaintextKey',
        '*.token',
        '*.SMTP_PASS',
      ],
      censor: '[REDACTED]',
    },
  });
}
