import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';

const BASE_PROD_ENV = {
  NODE_ENV: 'production',
  LOG_LEVEL: 'info',
  API_PORT: '4000',
  CORS_ORIGINS: 'https://opspilot.example.com',
  AI_SERVICE_URL: 'http://ai:8000',
  EXECUTOR_SERVICE_URL: 'http://executor:4012',
  INTERNAL_SERVICE_TOKEN: 'a'.repeat(48),
  WEBHOOK_HMAC_SECRET: 'b'.repeat(48),
  OTP_HMAC_SECRET: 'c'.repeat(48),
  SESSION_HMAC_SECRET: 'd'.repeat(48),
  EXECUTOR_SERVICE_TOKEN: 'e'.repeat(48),
  TOTP_ENCRYPTION_KEY: 'f'.repeat(48),
  MONGO_URI: 'mongodb://mongo:27017/opspilot',
  REDIS_URL: 'redis://redis:6379',
  ADMIN_EMAILS: 'Admin@Example.COM',
  OTP_EMAIL_TRANSPORT: 'smtp',
  SMTP_HOST: 'smtp.gmail.com',
  SMTP_PORT: '465',
  SMTP_SECURE: 'true',
  SMTP_USER: 'mailer@example.com',
  SMTP_PASS: 'app-password-16ch',
  SMTP_FROM: 'OpsPilot <no-reply@example.com>',
};

describe('Config loader (env.ts)', () => {
  it('hard-fails startup when NODE_ENV=production and OTP_EMAIL_TRANSPORT=console', () => {
    expect(() =>
      loadEnv({
        ...BASE_PROD_ENV,
        OTP_EMAIL_TRANSPORT: 'console',
      }),
    ).toThrow(/OTP_EMAIL_TRANSPORT=console is strictly forbidden/i);
  });

  it('enforces COOKIE_SECURE=true in production even if env sets false', () => {
    const env = loadEnv({
      ...BASE_PROD_ENV,
      COOKIE_SECURE: 'false',
    });
    expect(env.COOKIE_SECURE).toBe(true);
    expect(env.ADMIN_EMAILS).toEqual(['admin@example.com']);
  });

  it('rejects placeholder change-me secrets in production', () => {
    expect(() =>
      loadEnv({
        ...BASE_PROD_ENV,
        INTERNAL_SERVICE_TOKEN: 'change-me-generate-64-hex-chars-000000',
      }),
    ).toThrow(/strong secret/i);
  });

  it('rejects wildcard CORS origins in production', () => {
    expect(() =>
      loadEnv({
        ...BASE_PROD_ENV,
        CORS_ORIGINS: 'https://*.example.com',
      }),
    ).toThrow(/Wildcard CORS origins are forbidden/i);
  });

  it('rejects missing required secrets in development', () => {
    expect(() =>
      loadEnv({
        NODE_ENV: 'development',
        CORS_ORIGINS: 'http://localhost:5173',
        MONGO_URI: 'mongodb://localhost:27017/opspilot',
        REDIS_URL: 'redis://localhost:6379',
      }),
    ).toThrow(/INTERNAL_SERVICE_TOKEN/i);
  });

  it('allows console transport in development/test with explicit COOKIE_SECURE=false', () => {
    const env = loadEnv({
      NODE_ENV: 'development',
      CORS_ORIGINS: 'http://localhost:5173',
      INTERNAL_SERVICE_TOKEN: '1234567890123456',
      WEBHOOK_HMAC_SECRET: '1234567890123456',
      OTP_HMAC_SECRET: '1234567890123456',
      SESSION_HMAC_SECRET: '1234567890123456',
      MONGO_URI: 'mongodb://localhost:27017/opspilot',
      REDIS_URL: 'redis://localhost:6379',
      COOKIE_SECURE: 'false',
      OTP_EMAIL_TRANSPORT: 'console',
    });
    expect(env.OTP_EMAIL_TRANSPORT).toBe('console');
    expect(env.COOKIE_SECURE).toBe(false);
  });

  it('rejects localhost AI_SERVICE_URL or EXECUTOR_SERVICE_URL in production', () => {
    expect(() =>
      loadEnv({
        ...BASE_PROD_ENV,
        AI_SERVICE_URL: 'http://localhost:8000',
      }),
    ).toThrow(/AI_SERVICE_URL must not default to localhost/i);

    expect(() =>
      loadEnv({
        ...BASE_PROD_ENV,
        EXECUTOR_SERVICE_URL: 'http://127.0.0.1:4012',
      }),
    ).toThrow(/EXECUTOR_SERVICE_URL must not default to localhost/i);
  });
});
