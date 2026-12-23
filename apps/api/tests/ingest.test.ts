import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { IngestAcceptedResponseSchema } from '@opspilot/shared';
import { hmacSha256Hex } from '../src/lib/crypto.js';
import { ApiKeyModel } from '../src/modules/apikeys/model.js';
import { computeWebhookSignatureHeader } from '../src/modules/ingest/auth.js';
import { executeWithDlqFallback } from '../src/queues/index.js';
import { createTestContext, type TestContext } from './helpers/testContext.js';

describe('Machine ingestion (API keys, HMAC webhooks, idempotency, DLQ)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  beforeEach(async () => {
    await ctx.resetDb();
    await ctx.redis.quit();
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('creates hashed opsp_ API key (shown once), enforces scopes, and rejects after revocation', async () => {
    const admin = await ctx.createAuthSession('admin');

    const created = await request(ctx.app)
      .post('/api/v1/api-keys')
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ name: 'CI Deploy Notifier', scopes: ['ingest:events'] })
      .expect(201);

    const plaintextKey = created.body.plaintextKey as string;
    const keyId = created.body.apiKey.id as string;
    expect(plaintextKey.startsWith('opsp_')).toBe(true);

    // Ensure plaintext is NEVER persisted in Mongo
    const stored = await ApiKeyModel.findById(keyId);
    expect(stored?.keyHash).not.toBe(plaintextKey);
    expect(stored?.keyHash).toHaveLength(64);

    // Valid scope -> 202
    const okRes = await request(ctx.app)
      .post('/api/v1/ingest/events')
      .set('X-API-Key', plaintextKey)
      .send({
        eventId: 'evt-001',
        service: 'checkout',
        kind: 'config_reload',
        severity: 'info',
        message: 'Reloaded config',
        timestamp: new Date().toISOString(),
      })
      .expect(202);
    expect(IngestAcceptedResponseSchema.parse(okRes.body).accepted).toBe(1);
    expect(ctx.queues.alerts).toHaveLength(1);

    // Idempotent duplicate -> deduplicated
    const dupRes = await request(ctx.app)
      .post('/api/v1/ingest/events')
      .set('X-API-Key', plaintextKey)
      .send({
        eventId: 'evt-001',
        service: 'checkout',
        kind: 'config_reload',
        severity: 'info',
        message: 'Reloaded config',
        timestamp: new Date().toISOString(),
      })
      .expect(202);
    expect(dupRes.body.accepted).toBe(0);
    expect(dupRes.body.deduplicated).toBe(1);

    // Wrong scope -> 403
    await request(ctx.app)
      .post('/api/v1/ingest/alerts')
      .set('X-API-Key', plaintextKey)
      .send({
        source: 'alertmanager',
        alerts: [
          {
            fingerprint: 'fp-scope-test',
            service: 'checkout',
            signal: 'metric',
            severity: 'high',
            category: 'latency',
            value: 1200,
            startsAt: new Date().toISOString(),
          },
        ],
      })
      .expect(403);

    // Revoke key -> 401
    await request(ctx.app)
      .delete(`/api/v1/api-keys/${keyId}`)
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrfToken)
      .expect(200);

    await request(ctx.app)
      .post('/api/v1/ingest/events')
      .set('X-API-Key', plaintextKey)
      .send({
        eventId: 'evt-002',
        service: 'checkout',
        kind: 'config_reload',
        severity: 'info',
        message: 'Should fail',
        timestamp: new Date().toISOString(),
      })
      .expect(401);
  });

  it('verifies HMAC-SHA256 webhook signatures, blocks tampered/expired replays, and deduplicates alerts', async () => {
    const payload = {
      source: 'alertmanager',
      alerts: [
        {
          fingerprint: 'fp-checkout-5xx',
          service: 'checkout',
          signal: 'metric',
          severity: 'critical',
          category: 'error_rate',
          value: 0.42,
          threshold: 0.05,
          startsAt: new Date().toISOString(),
        },
      ],
    };
    const rawBody = JSON.stringify(payload);
    const nowSec = Math.floor(Date.now() / 1000);
    const validHeader = computeWebhookSignatureHeader(ctx.env.WEBHOOK_HMAC_SECRET, rawBody, nowSec);

    // Valid signature -> 202
    const accepted = await request(ctx.app)
      .post('/api/v1/ingest/alerts')
      .set('Content-Type', 'application/json')
      .set('X-OpsPilot-Signature', validHeader)
      .set('Idempotency-Key', 'batch-alert-001')
      .send(rawBody)
      .expect(202);
    expect(accepted.body.accepted).toBe(1);
    expect(accepted.body.deduplicated).toBe(0);

    // Replay same idempotency key -> deduplicated
    const replay = await request(ctx.app)
      .post('/api/v1/ingest/alerts')
      .set('Content-Type', 'application/json')
      .set('X-OpsPilot-Signature', validHeader)
      .set('Idempotency-Key', 'batch-alert-001')
      .send(rawBody)
      .expect(202);
    expect(replay.body.accepted).toBe(0);
    expect(replay.body.deduplicated).toBe(1);

    // Invalid signature -> 401
    const badHeader = computeWebhookSignatureHeader('wrong-secret-0123456789', rawBody, nowSec);
    await request(ctx.app)
      .post('/api/v1/ingest/alerts')
      .set('Content-Type', 'application/json')
      .set('X-OpsPilot-Signature', badHeader)
      .send(rawBody)
      .expect(401);

    // Expired replay timestamp -> 401
    const staleSec = nowSec - ctx.env.WEBHOOK_MAX_SKEW_SECONDS - 60;
    const staleHeader = computeWebhookSignatureHeader(ctx.env.WEBHOOK_HMAC_SECRET, rawBody, staleSec);
    const staleRes = await request(ctx.app)
      .post('/api/v1/ingest/alerts')
      .set('Content-Type', 'application/json')
      .set('X-OpsPilot-Signature', staleHeader)
      .send(rawBody)
      .expect(401);
    expect(staleRes.body.error.code).toBe('WEBHOOK_SIGNATURE_EXPIRED');

    // Also supports separate X-OpsPilot-Timestamp + sha256=<hex> format for /ingest/deploys
    const deployPayload = JSON.stringify({
      service: 'checkout',
      commitSha: '9f8e7d6c5b4a',
      author: 'dev@opspilot.test',
      diffSummary: 'Increase timeout',
      status: 'succeeded',
      deployedAt: new Date().toISOString(),
    });
    const separateSig = hmacSha256Hex(ctx.env.WEBHOOK_HMAC_SECRET, `${nowSec}.${deployPayload}`);
    const deployRes = await request(ctx.app)
      .post('/api/v1/ingest/deploys')
      .set('Content-Type', 'application/json')
      .set('X-OpsPilot-Timestamp', String(nowSec))
      .set('X-OpsPilot-Signature', `sha256=${separateSig}`)
      .send(deployPayload)
      .expect(202);
    expect(deployRes.body.accepted).toBe(1);
  });

  it('routes permanently failing queue jobs to DLQ after max retry attempts', async () => {
    const failingProcessor = async () => {
      throw new Error('Upstream telemetry timeout');
    };

    const first = await executeWithDlqFallback('job-1', 'alert', { x: 1 }, 0, {
      queueName: 'alerts',
      maxAttempts: 3,
      processor: failingProcessor,
      dlq: ctx.queues,
    });
    expect(first.status).toBe('retry');
    expect(ctx.queues.dlq).toHaveLength(0);

    const second = await executeWithDlqFallback('job-1', 'alert', { x: 1 }, 1, {
      queueName: 'alerts',
      maxAttempts: 3,
      processor: failingProcessor,
      dlq: ctx.queues,
    });
    expect(second.status).toBe('retry');
    expect(ctx.queues.dlq).toHaveLength(0);

    const third = await executeWithDlqFallback('job-1', 'alert', { x: 1 }, 2, {
      queueName: 'alerts',
      maxAttempts: 3,
      processor: failingProcessor,
      dlq: ctx.queues,
    });
    expect(third.status).toBe('dlq');
    expect(ctx.queues.dlq).toHaveLength(1);
    expect(ctx.queues.dlq[0]?.entry.sourceQueue).toBe('alerts');
    expect(ctx.queues.dlq[0]?.entry.attemptsMade).toBe(3);
    expect(ctx.queues.dlq[0]?.entry.errorMessage).toContain('timeout');
  });
});
