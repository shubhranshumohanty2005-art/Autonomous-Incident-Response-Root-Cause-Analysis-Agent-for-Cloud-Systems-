import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { computeActionBindingHash } from '@opspilot/shared';
import { createExecutorApp } from '../src/app.js';
import { loadExecutorEnv } from '../src/config/env.js';
import type { ControlActionRequest, ControlClient } from '../src/lib/controlClient.js';
import { InMemoryIdempotencyStore, InMemoryServiceLockManager } from '../src/lib/locks.js';
import type { RecoveryVerifier } from '../src/lib/verifier.js';

const TOKEN = 'exec-test-bearer-token-1234567890';

function makeEnv(overrides: Record<string, string> = {}) {
  return loadExecutorEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'fatal',
    EXECUTOR_PORT: '4012',
    EXECUTOR_SERVICE_TOKEN: TOKEN,
    DEMO_CONTROL_TOKEN: 'demo-ctrl-token-123456',
    ...overrides,
  });
}

function buildValidPayload(overrides: Record<string, unknown> = {}) {
  const orgId = 'org-alpha';
  const actionType = 'rollback' as const;
  const targetService = 'checkout';
  const currentVersion = 'sha-v2-bad';
  const targetVersion = 'sha-v1-good';
  const params = {
    service: 'checkout',
    currentSha: currentVersion,
    targetSha: targetVersion,
  };
  const paramsCanonical = JSON.stringify({
    service: params.service,
    currentSha: params.currentSha,
    targetSha: params.targetSha,
  });
  const actionHash = computeActionBindingHash({
    orgId,
    actionType,
    targetService,
    currentVersion,
    targetVersion,
    paramsCanonical,
  });

  return {
    orgId,
    actionId: 'act-1',
    incidentId: 'inc-1',
    actionType,
    targetService,
    params,
    currentVersion,
    targetVersion,
    actionHash,
    idempotencyKey: 'idem-rollback-001',
    approvalStatus: 'approved' as const,
    approvedBy: 'admin@alpha.test',
    expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    ...overrides,
  };
}

describe('Isolated Executor Service (apps/executor)', () => {
  it('serves health probes without auth and rejects unauthenticated /execute', async () => {
    const app = createExecutorApp({ env: makeEnv() });

    await request(app).get('/health/live').expect(200);
    await request(app).get('/health/ready').expect(200);

    await request(app).post('/execute').send(buildValidPayload()).expect(401);
    await request(app)
      .post('/execute')
      .set('Authorization', 'Bearer wrong-token-1234567890')
      .send(buildValidPayload())
      .expect(401);
  });

  it('rejects non-allow-listed action types (e.g. shell/exec) and invalid statuses', async () => {
    const executed: ControlActionRequest[] = [];
    const controlClient: ControlClient = {
      getCurrentVersion: async () => 'sha-v2-bad',
      executeAllowListed: async (req) => {
        executed.push(req);
        return { ok: true, summary: 'ok' };
      },
    };
    const app = createExecutorApp({ env: makeEnv(), controlClient });

    const shellRes = await request(app)
      .post('/execute')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send(
        buildValidPayload({
          actionType: 'shell_exec',
          params: { cmd: 'rm -rf /' },
        }),
      )
      .expect(400);
    expect(shellRes.body.reasonCode).toBe('INVALID_ALLOWLIST_PAYLOAD');

    const unapprovedRes = await request(app)
      .post('/execute')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send(buildValidPayload({ approvalStatus: 'pending' }))
      .expect(400);
    expect(unapprovedRes.body.reasonCode).toBe('INVALID_ALLOWLIST_PAYLOAD');
    expect(executed).toHaveLength(0);
  });

  it('rejects actionHash mismatch and expired approvals', async () => {
    const app = createExecutorApp({ env: makeEnv() });

    const badHash = await request(app)
      .post('/execute')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send(buildValidPayload({ actionHash: 'f'.repeat(64) }))
      .expect(409);
    expect(badHash.body.reasonCode).toBe('ACTION_HASH_MISMATCH');

    const expired = await request(app)
      .post('/execute')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send(buildValidPayload({ expiresAt: new Date(Date.now() - 5000).toISOString() }))
      .expect(409);
    expect(expired.body.reasonCode).toBe('ACTION_EXPIRED');
  });

  it('executes allow-listed action once on idempotency double-click and verifies recovery', async () => {
    const calls: ControlActionRequest[] = [];
    const controlClient: ControlClient = {
      getCurrentVersion: async () => 'sha-v2-bad',
      executeAllowListed: async (req) => {
        calls.push(req);
        return { ok: true, summary: 'Rolled back checkout to sha-v1-good' };
      },
    };
    const verifier: RecoveryVerifier = {
      verifyRecovery: async (service) => ({
        recovered: true,
        summary: `${service} reports up=1`,
      }),
    };

    const app = createExecutorApp({
      env: makeEnv(),
      controlClient,
      verifier,
      idempotencyStore: new InMemoryIdempotencyStore(),
      lockManager: new InMemoryServiceLockManager(),
    });

    const payload = buildValidPayload();
    const first = await request(app)
      .post('/execute')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send(payload)
      .expect(200);
    expect(first.body.status).toBe('verified');
    expect(first.body.deduplicated).toBe(false);

    // Double-click with exact same idempotencyKey MUST NOT execute a second time
    const second = await request(app)
      .post('/execute')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send(payload)
      .expect(200);
    expect(second.body.status).toBe('verified');
    expect(second.body.deduplicated).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('cancels execution when live service version drifted since approval', async () => {
    const calls: ControlActionRequest[] = [];
    const controlClient: ControlClient = {
      getCurrentVersion: async () => 'sha-v3-drifted',
      executeAllowListed: async (req) => {
        calls.push(req);
        return { ok: true, summary: 'should not happen' };
      },
    };
    const app = createExecutorApp({ env: makeEnv(), controlClient });

    const res = await request(app)
      .post('/execute')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send(buildValidPayload())
      .expect(409);
    expect(res.body.status).toBe('cancelled');
    expect(res.body.reasonCode).toBe('VERSION_DRIFT');
    expect(calls).toHaveLength(0);
  });

  it('blocks concurrent execution via per-service distributed lock', async () => {
    const lockManager = new InMemoryServiceLockManager();
    await lockManager.acquire('lock:org-alpha:checkout', 60);

    const app = createExecutorApp({ env: makeEnv(), lockManager });
    const res = await request(app)
      .post('/execute')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send(buildValidPayload())
      .expect(409);
    expect(res.body.reasonCode).toBe('SERVICE_LOCKED');
  });

  it('returns failed without automatically retrying a different action on failure', async () => {
    const calls: ControlActionRequest[] = [];
    const controlClient: ControlClient = {
      getCurrentVersion: async () => 'sha-v2-bad',
      executeAllowListed: async (req) => {
        calls.push(req);
        return { ok: false, summary: 'Rollback image pull failed', reasonCode: 'CONTROL_HTTP_500' };
      },
    };
    const app = createExecutorApp({ env: makeEnv(), controlClient });

    const res = await request(app)
      .post('/execute')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send(buildValidPayload())
      .expect(502);
    expect(res.body.status).toBe('failed');
    expect(res.body.reasonCode).toBe('CONTROL_HTTP_500');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.actionType).toBe('rollback');
  });

  it('marks action unrecovered if Prometheus verification fails', async () => {
    const controlClient: ControlClient = {
      getCurrentVersion: async () => 'sha-v2-bad',
      executeAllowListed: async () => ({ ok: true, summary: 'Executed rollback' }),
    };
    const verifier: RecoveryVerifier = {
      verifyRecovery: async () => ({ recovered: false, summary: 'Error rate still elevated' }),
    };
    const app = createExecutorApp({ env: makeEnv(), controlClient, verifier });

    const res = await request(app)
      .post('/execute')
      .set('Authorization', `Bearer ${TOKEN}`)
      .send(buildValidPayload())
      .expect(200);
    expect(res.body.status).toBe('unrecovered');
    expect(res.body.reasonCode).toBe('RECOVERY_NOT_CONFIRMED');
  });

  it('requires explicit control and Prometheus URLs in production', () => {
    expect(() =>
      loadExecutorEnv({
        NODE_ENV: 'production',
        EXECUTOR_SERVICE_TOKEN: 'x'.repeat(40),
        DEMO_CONTROL_TOKEN: 'y'.repeat(24),
      }),
    ).toThrow(/DEMO_CONTROL_GATEWAY_URL/i);

    const validProd = loadExecutorEnv({
      NODE_ENV: 'production',
      EXECUTOR_SERVICE_TOKEN: 'x'.repeat(40),
      DEMO_CONTROL_TOKEN: 'y'.repeat(24),
      DEMO_CONTROL_GATEWAY_URL: 'http://gateway-ctrl:3001',
      DEMO_CONTROL_CATALOG_URL: 'http://catalog-ctrl:3002',
      DEMO_CONTROL_CHECKOUT_URL: 'http://checkout-ctrl:3003',
      DEMO_CONTROL_PAYMENT_URL: 'http://payment-ctrl:3004',
      PROMETHEUS_URL: 'http://prom:9090',
    });
    expect(validProd.PROMETHEUS_URL).toBe('http://prom:9090');
  });

  it('executes all 4 allow-listed actions (restart, rollback, scale, feature_flag)', async () => {
    const executedTypes: string[] = [];
    const controlClient: ControlClient = {
      getCurrentVersion: async (_service, actionType) =>
        actionType === 'scale' ? 'replicas:1' : 'sha-v1-bad',
      executeAllowListed: async (req) => {
        executedTypes.push(req.actionType);
        return { ok: true, summary: `Executed ${req.actionType}` };
      },
    };
    const verifier: RecoveryVerifier = {
      verifyRecovery: async () => ({ recovered: true, summary: 'up=1' }),
    };
    const app = createExecutorApp({ env: makeEnv(), controlClient, verifier });

    const cases: Array<{
      actionType: 'restart' | 'rollback' | 'scale' | 'feature_flag';
      currentVersion: string;
      targetVersion: string;
      params: Record<string, unknown>;
      canonical: string;
    }> = [
      {
        actionType: 'restart',
        currentVersion: 'running',
        targetVersion: 'restarted',
        params: { service: 'checkout', reason: 'Memory leak' },
        canonical: JSON.stringify({ service: 'checkout', reason: 'Memory leak' }),
      },
      {
        actionType: 'rollback',
        currentVersion: 'sha-v1-bad',
        targetVersion: 'sha-v0-good',
        params: { service: 'checkout', currentSha: 'sha-v1-bad', targetSha: 'sha-v0-good' },
        canonical: JSON.stringify({
          service: 'checkout',
          currentSha: 'sha-v1-bad',
          targetSha: 'sha-v0-good',
        }),
      },
      {
        actionType: 'scale',
        currentVersion: 'replicas:1',
        targetVersion: 'replicas:4',
        params: { service: 'catalog', currentReplicas: 1, targetReplicas: 4 },
        canonical: JSON.stringify({ service: 'catalog', currentReplicas: 1, targetReplicas: 4 }),
      },
      {
        actionType: 'feature_flag',
        currentVersion: 'heavy_query:true',
        targetVersion: 'heavy_query:false',
        params: { service: 'payment', flagKey: 'heavy_query', enabled: false },
        canonical: JSON.stringify({ service: 'payment', flagKey: 'heavy_query', enabled: false }),
      },
    ];

    for (let i = 0; i < cases.length; i += 1) {
      const c = cases[i]!;
      const targetService = String(c.params['service']);
      const actionHash = computeActionBindingHash({
        orgId: 'org-alpha',
        actionType: c.actionType,
        targetService,
        currentVersion: c.currentVersion,
        targetVersion: c.targetVersion,
        paramsCanonical: c.canonical,
      });
      const res = await request(app)
        .post('/execute')
        .set('Authorization', `Bearer ${TOKEN}`)
        .send({
          orgId: 'org-alpha',
          actionId: `act-${i}`,
          incidentId: 'inc-all-4',
          actionType: c.actionType,
          targetService,
          params: c.params,
          currentVersion: c.currentVersion,
          targetVersion: c.targetVersion,
          actionHash,
          idempotencyKey: `idem-all4-${c.actionType}`,
          approvalStatus: 'approved',
          approvedBy: 'admin@alpha.test',
          expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
        })
        .expect(200);
      expect(res.body.status).toBe('verified');
    }
    expect(executedTypes).toEqual(['restart', 'rollback', 'scale', 'feature_flag']);
  });

  it('checks replicas (not commitSha) for scale drift via HttpDemoControlClient', async () => {
    const originalFetch = globalThis.fetch;
    const requestedUrls: string[] = [];
    let observedReplicas = 1;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      if (url.endsWith('/_control/status')) {
        return new Response(
          JSON.stringify({ commitSha: '1a2b3c4d5e6f', replicas: observedReplicas }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ summary: 'Scaled checkout to 3 replicas' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const env = makeEnv({ DEMO_CONTROL_CHECKOUT_URL: 'http://checkout-ctrl.local:8102' });
      const verifier: RecoveryVerifier = {
        verifyRecovery: async () => ({ recovered: true, summary: 'up=1' }),
      };
      const app = createExecutorApp({ env, verifier });

      const params = { service: 'checkout', currentReplicas: 1, targetReplicas: 3 };
      const actionHash = computeActionBindingHash({
        orgId: 'org-alpha',
        actionType: 'scale',
        targetService: 'checkout',
        currentVersion: 'replicas:1',
        targetVersion: 'replicas:3',
        paramsCanonical: JSON.stringify(params),
      });

      const okRes = await request(app)
        .post('/execute')
        .set('Authorization', `Bearer ${TOKEN}`)
        .send({
          orgId: 'org-alpha',
          actionId: 'act-scale-ok',
          incidentId: 'inc-scale',
          actionType: 'scale',
          targetService: 'checkout',
          params,
          currentVersion: 'replicas:1',
          targetVersion: 'replicas:3',
          actionHash,
          idempotencyKey: 'idem-scale-ok',
          approvalStatus: 'approved',
          approvedBy: 'admin@alpha.test',
          expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
        })
        .expect(200);
      expect(okRes.body.status).toBe('verified');

      observedReplicas = 2;
      const driftRes = await request(app)
        .post('/execute')
        .set('Authorization', `Bearer ${TOKEN}`)
        .send({
          orgId: 'org-alpha',
          actionId: 'act-scale-drift',
          incidentId: 'inc-scale',
          actionType: 'scale',
          targetService: 'checkout',
          params,
          currentVersion: 'replicas:1',
          targetVersion: 'replicas:3',
          actionHash,
          idempotencyKey: 'idem-scale-drift',
          approvalStatus: 'approved',
          approvedBy: 'admin@alpha.test',
          expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
        })
        .expect(409);
      expect(driftRes.body.reasonCode).toBe('VERSION_DRIFT');
      expect(driftRes.body.summary).toContain('expected "replicas:1", observed "replicas:2"');
      expect(requestedUrls.some((u) => u.endsWith('/_control/scale'))).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
