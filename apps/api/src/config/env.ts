import { z } from 'zod';

const BooleanFromEnvSchema = z
  .union([z.boolean(), z.string()])
  .transform((value, ctx) => {
    if (typeof value === 'boolean') return value;
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
    if (normalized === 'false' || normalized === '0' || normalized === 'no' || normalized === '') {
      return false;
    }
    ctx.addIssue({
      code: 'custom',
      message: `Invalid boolean value: "${value}"`,
    });
    return z.NEVER;
  });

const CommaListSchema = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  );

const stripQuotes = (value: string): string => value.trim().replace(/^["']|["']$/g, '');

const OptionalUrlSchema = z
  .string()
  .optional()
  .default('')
  .transform((v) => v.trim())
  .refine((v) => {
    if (!v) return true;
    try {
      const parsed = new URL(v);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Must be a valid http(s) URL when provided');

const EnvInputSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    DEFAULT_TIMEZONE: z.string().min(1).default('UTC'),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    TRUST_PROXY: BooleanFromEnvSchema.default(false),

    CORS_ORIGINS: CommaListSchema.refine(
      (origins) => origins.length > 0,
      'CORS_ORIGINS must specify at least one allowed origin',
    ).refine((origins) => {
      return origins.every((origin) => {
        try {
          const parsed = new URL(origin);
          return parsed.protocol === 'http:' || parsed.protocol === 'https:';
        } catch {
          return false;
        }
      });
    }, 'Every entry in CORS_ORIGINS must be a valid http(s) origin URL'),

    AI_SERVICE_URL: z.url().default('http://localhost:8000'),
    EXECUTOR_SERVICE_URL: z.url().default('http://localhost:4012'),
    PROMETHEUS_URL: OptionalUrlSchema,
    LOKI_URL: OptionalUrlSchema,
    TEMPO_URL: OptionalUrlSchema,
    EXECUTOR_SERVICE_TOKEN: z.string().optional().default(''),
    INTERNAL_SERVICE_TOKEN: z.string().min(16, 'INTERNAL_SERVICE_TOKEN must be at least 16 chars'),
    WEBHOOK_HMAC_SECRET: z.string().min(16, 'WEBHOOK_HMAC_SECRET must be at least 16 chars'),
    WEBHOOK_MAX_SKEW_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
    OTP_HMAC_SECRET: z.string().min(16, 'OTP_HMAC_SECRET must be at least 16 chars'),
    SESSION_HMAC_SECRET: z.string().min(16, 'SESSION_HMAC_SECRET must be at least 16 chars'),
    TOTP_ENCRYPTION_KEY: z.string().optional().default(''),

    MONGO_URI: z.string().min(1, 'MONGO_URI is required'),
    REDIS_URL: z.string().min(1, 'REDIS_URL is required'),

    DEFAULT_ORG_ID: z.string().min(1).max(128).default('org-default'),
    ADMIN_EMAILS: CommaListSchema.transform((emails) => emails.map((e) => e.toLowerCase())),
    COOKIE_SECURE: BooleanFromEnvSchema.default(true),
    COOKIE_NAME: z.string().min(1).default('opspilot_session'),
    REFRESH_COOKIE_NAME: z.string().min(1).default('opspilot_refresh'),
    TRUSTED_DEVICE_COOKIE_NAME: z.string().min(1).default('opspilot_trusted_device'),
    CSRF_COOKIE_NAME: z.string().min(1).default('opspilot_csrf'),
    SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(24),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(14),
    TRUSTED_DEVICE_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),

    FIREBASE_PROJECT_ID: z.string().optional().default('').transform(stripQuotes),
    FIREBASE_CLIENT_EMAIL: z.string().optional().default('').transform(stripQuotes),
    FIREBASE_PRIVATE_KEY: z
      .string()
      .optional()
      .default('')
      .transform((value) => stripQuotes(value).replace(/\\n/g, '\n')),

    OTP_EMAIL_TRANSPORT: z.enum(['smtp', 'console']).default('console'),
    SMTP_HOST: z.string().default('smtp.gmail.com').transform(stripQuotes),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(465),
    SMTP_SECURE: BooleanFromEnvSchema.default(true),
    SMTP_USER: z.string().optional().default('').transform(stripQuotes),
    SMTP_PASS: z.string().optional().default('').transform(stripQuotes),
    SMTP_FROM: z.string().default('OpsPilot Security <no-reply@example.com>').transform(stripQuotes),

    OTP_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
    OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
    OTP_LOCK_SECONDS: z.coerce.number().int().min(60).max(7200).default(900),
    OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(10).max(300).default(60),
    OTP_MAX_SENDS_PER_HOUR: z.coerce.number().int().min(1).max(20).default(5),

    WEB_APP_URL: z
      .url()
      .refine((v) => {
        const parsed = new URL(v);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      }, 'WEB_APP_URL must be a valid http(s) URL')
      .default('http://localhost:5173'),
    NOTIFICATION_DEDUP_SECONDS: z.coerce.number().int().min(1).max(86400).default(900),
    NOTIFICATION_MAX_PER_HOUR: z.coerce.number().int().min(1).max(1000).default(10),
    NOTIFICATIONS_ENABLED: BooleanFromEnvSchema.default(true),

    REMEDIATION_KILL_SWITCH: BooleanFromEnvSchema.default(false),
    ENFORCE_FOUR_EYES: BooleanFromEnvSchema.default(false),
    APPROVAL_EXPIRY_MINUTES: z.coerce.number().int().min(1).max(15).default(5),
    ALERT_CORRELATION_WINDOW_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
    ALERT_COOLDOWN_SECONDS: z.coerce.number().int().min(0).max(3600).default(300),

    RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().min(1).max(3600).default(60),
    RATE_LIMIT_MAX_IP: z.coerce.number().int().min(1).max(10000).default(120),
    RATE_LIMIT_MAX_USER: z.coerce.number().int().min(1).max(10000).default(240),
    RATE_LIMIT_AUTH_MAX_IP: z.coerce.number().int().min(1).max(1000).default(20),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production') {
      if (env.OTP_EMAIL_TRANSPORT === 'console') {
        ctx.addIssue({
          code: 'custom',
          path: ['OTP_EMAIL_TRANSPORT'],
          message:
            'OTP_EMAIL_TRANSPORT=console is strictly forbidden when NODE_ENV=production. Configure SMTP.',
        });
      }
      if (env.OTP_EMAIL_TRANSPORT === 'smtp') {
        if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASS || !env.SMTP_FROM) {
          ctx.addIssue({
            code: 'custom',
            path: ['SMTP_USER'],
            message:
              'SMTP_HOST, SMTP_USER, SMTP_PASS, and SMTP_FROM are required when OTP_EMAIL_TRANSPORT=smtp in production.',
          });
        }
      }
      const secrets = [
        ['INTERNAL_SERVICE_TOKEN', env.INTERNAL_SERVICE_TOKEN],
        ['WEBHOOK_HMAC_SECRET', env.WEBHOOK_HMAC_SECRET],
        ['OTP_HMAC_SECRET', env.OTP_HMAC_SECRET],
        ['SESSION_HMAC_SECRET', env.SESSION_HMAC_SECRET],
        ['EXECUTOR_SERVICE_TOKEN', env.EXECUTOR_SERVICE_TOKEN],
        ['TOTP_ENCRYPTION_KEY', env.TOTP_ENCRYPTION_KEY],
      ] as const;
      for (const [name, value] of secrets) {
        if (!value || value.startsWith('change-me') || value.length < 32) {
          ctx.addIssue({
            code: 'custom',
            path: [name],
            message: `${name} must be a strong secret (>= 32 chars, not a placeholder) in production.`,
          });
        }
      }
      if (env.CORS_ORIGINS.some((origin) => origin.includes('*'))) {
        ctx.addIssue({
          code: 'custom',
          path: ['CORS_ORIGINS'],
          message: 'Wildcard CORS origins are forbidden in production.',
        });
      }
      for (const [name, value] of [
        ['AI_SERVICE_URL', env.AI_SERVICE_URL],
        ['EXECUTOR_SERVICE_URL', env.EXECUTOR_SERVICE_URL],
      ] as const) {
        const hostname = new URL(value).hostname.toLowerCase();
        if (hostname === 'localhost' || hostname === '127.0.0.1') {
          ctx.addIssue({
            code: 'custom',
            path: [name],
            message: `${name} must not default to localhost/127.0.0.1 in production; configure an explicit service URL.`,
          });
        }
      }
    }
  });

export type AppEnv = Omit<z.infer<typeof EnvInputSchema>, 'COOKIE_SECURE'> & {
  COOKIE_SECURE: boolean;
};

/**
 * Validates and normalizes process environment variables.
 * Throws an explicit Error listing every invalid field if validation fails.
 */
export function loadEnv(raw: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = EnvInputSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid API environment configuration:\n${details}`);
  }
  const data = parsed.data;
  // Enforce Secure cookies unconditionally in production regardless of raw COOKIE_SECURE input.
  const cookieSecure = data.NODE_ENV === 'production' ? true : data.COOKIE_SECURE;
  return {
    ...data,
    COOKIE_SECURE: cookieSecure,
  };
}
