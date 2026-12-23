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
});
