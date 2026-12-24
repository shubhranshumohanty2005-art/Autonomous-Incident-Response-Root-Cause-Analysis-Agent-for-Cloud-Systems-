import { z } from 'zod';

const ExecutorEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    EXECUTOR_PORT: z.coerce.number().int().min(1).max(65535).default(4012),
    EXECUTOR_SERVICE_TOKEN: z.string().min(16, 'EXECUTOR_SERVICE_TOKEN must be at least 16 chars'),
    DEMO_CONTROL_TOKEN: z.string().optional().default(''),
    DEMO_CONTROL_GATEWAY_URL: z.url().optional().default('http://gateway:3001'),
    DEMO_CONTROL_CATALOG_URL: z.url().optional().default('http://catalog:3002'),
    DEMO_CONTROL_CHECKOUT_URL: z.url().optional().default('http://checkout:3003'),
    DEMO_CONTROL_PAYMENT_URL: z.url().optional().default('http://payment:3004'),
    PROMETHEUS_URL: z.url().optional().default('http://prometheus:9090'),
    IDEMPOTENCY_TTL_SECONDS: z.coerce.number().int().min(60).max(86_400).default(3600),
    LOCK_TTL_SECONDS: z.coerce.number().int().min(5).max(300).default(60),
    REQUEST_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(10_000),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production') {
      if (env.EXECUTOR_SERVICE_TOKEN.startsWith('change-me') || env.EXECUTOR_SERVICE_TOKEN.length < 32) {
        ctx.addIssue({
          code: 'custom',
          path: ['EXECUTOR_SERVICE_TOKEN'],
          message: 'EXECUTOR_SERVICE_TOKEN must be >= 32 chars and not a placeholder in production.',
        });
      }
      if (!env.DEMO_CONTROL_TOKEN || env.DEMO_CONTROL_TOKEN.length < 16) {
        ctx.addIssue({
          code: 'custom',
          path: ['DEMO_CONTROL_TOKEN'],
          message: 'DEMO_CONTROL_TOKEN must be configured (>= 16 chars) in production.',
        });
      }
    }
  });

export type ExecutorEnv = z.infer<typeof ExecutorEnvSchema>;

export function loadExecutorEnv(raw: NodeJS.ProcessEnv = process.env): ExecutorEnv {
  const parsed = ExecutorEnvSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid executor environment configuration:\n${details}`);
  }
  if (parsed.data.NODE_ENV === 'production') {
    const requiredProdUrls = [
      'DEMO_CONTROL_GATEWAY_URL',
      'DEMO_CONTROL_CATALOG_URL',
      'DEMO_CONTROL_CHECKOUT_URL',
      'DEMO_CONTROL_PAYMENT_URL',
      'PROMETHEUS_URL',
    ] as const;
    const missing = requiredProdUrls.filter((key) => !raw[key]?.trim());
    if (missing.length > 0) {
      throw new Error(
        `Invalid executor environment configuration:\n${missing.map((k) => `  - ${k}: must be explicitly configured in production (no default fallback).`).join('\n')}`,
      );
    }
  }
  return parsed.data;
}

export function resolveControlBaseUrl(env: ExecutorEnv, service: string): string | null {
  switch (service) {
    case 'gateway':
      return env.DEMO_CONTROL_GATEWAY_URL.replace(/\/$/, '');
    case 'catalog':
      return env.DEMO_CONTROL_CATALOG_URL.replace(/\/$/, '');
    case 'checkout':
      return env.DEMO_CONTROL_CHECKOUT_URL.replace(/\/$/, '');
    case 'payment':
      return env.DEMO_CONTROL_PAYMENT_URL.replace(/\/$/, '');
    default:
      return null;
  }
}
