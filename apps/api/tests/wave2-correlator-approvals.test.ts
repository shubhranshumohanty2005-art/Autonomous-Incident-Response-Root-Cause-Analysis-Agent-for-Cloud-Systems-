import request from 'supertest';
import pino from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Role } from '@opspilot/shared';
import { createApp } from '../src/app.js';
import { generateOpaqueToken, hashWithPepper } from '../src/lib/crypto.js';
import { computeTotpCode, computeTotpCodeForStep, getTotpStep } from '../src/lib/totp.js';
import type { ExecutorClient, ExecutorRequestPayload } from '../src/modules/actions/executorClient.js';
import { ActionModel } from '../src/modules/actions/model.js';
import { computeWebhookSignatureHeader } from '../src/modules/ingest/auth.js';
import { computeNoiseReductionMetrics } from '../src/modules/ingest/correlator.js';
import { IncidentModel } from '../src/modules/incidents/model.js';
import { ServiceModel } from '../src/modules/services/model.js';
import { UserModel } from '../src/modules/users/model.js';
import { createTestContext, type TestContext } from './helpers/testContext.js';

async function createOrgUser(ctx: TestContext, orgId: string, role: Role, email: string) {
  const user = await UserModel.create({
    orgId,
    firebaseUid: `fb-${orgId}-${email}`,
    email,
    name: `${orgId} ${role}`,
    photo: null,
    role,
    lastLoginAt: new Date(),
  });
  const sessionToken = generateOpaqueToken(32);
  const sessionHash = hashWithPepper(ctx.env.SESSION_HMAC_SECRET, sessionToken);
  const csrfToken = generateOpaqueToken(24);
  await ctx.redis.set(
    `session:${sessionHash}`,
    JSON.stringify({
      userId: user._id.toString(),
      orgId,
      firebaseUid: user.firebaseUid,
      email: user.email,
      name: user.name,
      role: user.role,
      csrfToken,
      trustedDevice: false,
      createdAt: new Date().toISOString(),
    }),
    { ex: 3600 },
  );
  return {
    userId: user._id.toString(),
    orgId,
    email,
    role,
    cookie: `${ctx.env.COOKIE_NAME}=${sessionToken}; ${ctx.env.CSRF_COOKIE_NAME}=${csrfToken}`,
    csrfToken,
  };
}

describe('Wave 2: Alert correlator, hardened approvals (5m, hash, four-eyes, TOTP), per-org kill switch, executor handoff', () => {
  const executorCalls: ExecutorRequestPayload[] = [];
  const fakeExecutor: ExecutorClient = {
    execute: async (payload) => {
      executorCalls.push(payload);
      return {
        status: 'verified',
        summary: `Verified ${payload.actionType} on ${payload.targetService}`,
        executedAt: new Date().toISOString(),
        verifiedAt: new Date().toISOString(),
      };
    },
  };

  let ctx: TestContext;
  let appWithExecutor: ReturnType<typeof createApp>;

  beforeAll(async () => {
    ctx = await createTestContext({
      envOverrides: {
        ENFORCE_FOUR_EYES: 'true',
      },
    });
    appWithExecutor = createApp({
      env: ctx.env,
      logger: pino({ level: 'silent' }),
      redis: ctx.redis,
      queues: ctx.queues,
      firebaseVerifier: ctx.firebase,
      otpMailer: ctx.mailer,
      executorClient: fakeExecutor,
    });
  });

  beforeEach(async () => {
    await ctx.resetDb();
    await ctx.redis.quit();
    executorCalls.length = 0;
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('correlates burst and dependency-cluster alerts into ONE incident with measured noise reduction', async () => {
    await ServiceModel.create([
      {
        orgId: 'org-default',
        name: 'gateway',
        owner: 'platform',
        tier: 'tier-0',
        dependencies: ['checkout'],
        repo: 'https://github.com/org/gateway',
        healthStatus: 'degraded',
      },
      {
        orgId: 'org-default',
        name: 'checkout',
        owner: 'commerce',
        tier: 'tier-0',
        dependencies: ['payment'],
        repo: 'https://github.com/org/checkout',
        healthStatus: 'degraded',
      },
      {
        orgId: 'org-default',
        name: 'payment',
        owner: 'payments',
        tier: 'tier-0',
        dependencies: [],
        repo: 'https://github.com/org/payment',
        healthStatus: 'down',
      },
    ]);

    const now = Date.now();
    const alerts = [
      {
        fingerprint: 'fp-pay-err',
        service: 'payment',
        signal: 'metric',
        severity: 'high',
        category: 'error_rate',
        value: 0.3,
        startsAt: new Date(now).toISOString(),
      },
      {
        fingerprint: 'fp-pay-err',
        service: 'payment',
        signal: 'metric',
        severity: 'critical',
        category: 'error_rate',
        value: 0.5,
        startsAt: new Date(now + 10_000).toISOString(),
      },
      {
        fingerprint: 'fp-checkout-lat',
        service: 'checkout',
        signal: 'trace',
        severity: 'high',
        category: 'latency',
        value: 2500,
        startsAt: new Date(now + 20_000).toISOString(),
      },
      {
        fingerprint: 'fp-gw-5xx',
        service: 'gateway',
        signal: 'metric',
        severity: 'critical',
        category: 'error_rate',
        value: 0.4,
        startsAt: new Date(now + 30_000).toISOString(),
      },
    ];

    const body = JSON.stringify({ source: 'alertmanager', alerts });
    const sig = computeWebhookSignatureHeader(
      ctx.env.WEBHOOK_HMAC_SECRET,
      body,
      Math.floor(now / 1000),
    );

    const res = await request(ctx.app)
      .post('/api/v1/ingest/alerts')
      .set('Content-Type', 'application/json')
      .set('X-OpsPilot-Signature', sig)
      .send(body)
      .expect(202);
    expect(res.body.accepted).toBe(4);

    // All 4 alerts collapsed into ONE incident via fingerprint + dependency graph!
    const incidents = await IncidentModel.find({ orgId: 'org-default' });
    expect(incidents).toHaveLength(1);
    expect(incidents[0]?.alertCount).toBe(4);
    expect(incidents[0]?.services.sort()).toEqual(['checkout', 'gateway', 'payment']);
    expect(incidents[0]?.severity).toBe('critical');

    const metrics = await computeNoiseReductionMetrics('org-default');
    expect(metrics.rawAlerts).toBe(4);
    expect(metrics.groupedIncidents).toBe(1);
    expect(metrics.noiseReduction).toBeCloseTo(0.75, 4);
  });

  it('enforces 5-minute default expiry, four-eyes separation of duties, enterprise roles, actionHash binding, fresh TOTP, and per-org kill switch', async () => {
    const responder = await createOrgUser(ctx, 'org-a', 'responder', 'resp@a.test');
    const approver = await createOrgUser(ctx, 'org-a', 'approver', 'appr@a.test');
    const adminA = await createOrgUser(ctx, 'org-a', 'admin', 'admin@a.test');
    const adminB = await createOrgUser(ctx, 'org-b', 'admin', 'admin@b.test');
    const respB = await createOrgUser(ctx, 'org-b', 'responder', 'resp@b.test');

    // Default approval expiry is 5 minutes (not 15)
    expect(ctx.env.APPROVAL_EXPIRY_MINUTES).toBe(5);

    // Responder proposes a low-risk action
    const lowDryRun = await request(ctx.app)
      .post('/api/v1/actions/dry-run')
      .set('Cookie', responder.cookie)
      .set('X-CSRF-Token', responder.csrfToken)
      .send({
        incidentId: 'inc-w2-1',
        type: 'restart',
        params: { service: 'checkout', reason: 'Hung worker pool' },
      })
      .expect(200);
    const lowAction = await ActionModel.findById(lowDryRun.body.actionId);
    const ttlMs = lowAction!.expiresAt.getTime() - Date.now();
    expect(ttlMs).toBeGreaterThan(240_000);
    expect(ttlMs).toBeLessThanOrEqual(305_000);
    const actionHash = lowDryRun.body.actionHash as string;
    expect(actionHash).toMatch(/^[a-f0-9]{64}$/);

    // Responder CANNOT approve actions (403)
    await request(ctx.app)
      .post(`/api/v1/actions/${lowDryRun.body.actionId}/approve`)
      .set('Cookie', responder.cookie)
      .set('X-CSRF-Token', responder.csrfToken)
      .send({ actionHash })
      .expect(403);

    // Wrong actionHash MUST be rejected (409)
    const badHash = await request(ctx.app)
      .post(`/api/v1/actions/${lowDryRun.body.actionId}/approve`)
      .set('Cookie', approver.cookie)
      .set('X-CSRF-Token', approver.csrfToken)
      .send({ actionHash: '0'.repeat(64) })
      .expect(409);
    expect(badHash.body.error.code).toBe('ACTION_HASH_MISMATCH');

    // Approver self-approval blocked by ENFORCE_FOUR_EYES
    const selfDryRun = await request(ctx.app)
      .post('/api/v1/actions/dry-run')
      .set('Cookie', approver.cookie)
      .set('X-CSRF-Token', approver.csrfToken)
      .send({
        incidentId: 'inc-w2-self',
        type: 'restart',
        params: { service: 'checkout', reason: 'Self-requested' },
      })
      .expect(200);
    const selfRes = await request(ctx.app)
      .post(`/api/v1/actions/${selfDryRun.body.actionId}/approve`)
      .set('Cookie', approver.cookie)
      .set('X-CSRF-Token', approver.csrfToken)
      .send({ actionHash: selfDryRun.body.actionHash })
      .expect(403);
    expect(selfRes.body.error.code).toBe('FOUR_EYES_REQUIRED');

    // Enroll TOTP for approver -> fresh TOTP MUST be required to approve!
    const setup = await request(ctx.app)
      .post('/api/v1/auth/totp/setup')
      .set('Cookie', approver.cookie)
      .set('X-CSRF-Token', approver.csrfToken)
      .expect(200);
    const secret = setup.body.manualEntryKey as string;
    const confirmCode = computeTotpCode(secret);
    await request(ctx.app)
      .post('/api/v1/auth/totp/confirm')
      .set('Cookie', approver.cookie)
      .set('X-CSRF-Token', approver.csrfToken)
      .send({ code: confirmCode })
      .expect(200);

    // Without totpCode -> 401 TOTP_REQUIRED
    const missingTotp = await request(ctx.app)
      .post(`/api/v1/actions/${lowDryRun.body.actionId}/approve`)
      .set('Cookie', approver.cookie)
      .set('X-CSRF-Token', approver.csrfToken)
      .send({ actionHash })
      .expect(401);
    expect(missingTotp.body.error.code).toBe('TOTP_REQUIRED');

    // Replayed TOTP code -> 401 TOTP_REPLAYED
    const replayTotp = await request(ctx.app)
      .post(`/api/v1/actions/${lowDryRun.body.actionId}/approve`)
      .set('Cookie', approver.cookie)
      .set('X-CSRF-Token', approver.csrfToken)
      .send({ actionHash, totpCode: confirmCode })
      .expect(401);
    expect(replayTotp.body.error.code).toBe('TOTP_REPLAYED');

    // Fresh +1 step TOTP -> succeeds!
    const freshTotp = computeTotpCodeForStep(secret, getTotpStep() + 1);
    const approved = await request(appWithExecutor)
      .post(`/api/v1/actions/${lowDryRun.body.actionId}/approve`)
      .set('Cookie', approver.cookie)
      .set('X-CSRF-Token', approver.csrfToken)
      .send({ actionHash, totpCode: freshTotp })
      .expect(200);
    expect(approved.body.action.status).toBe('verified');
    expect(executorCalls).toHaveLength(1);
    expect(executorCalls[0]?.actionHash).toBe(actionHash);
    expect(executorCalls[0]?.orgId).toBe('org-a');

    // Per-org kill switch: Org A blocked, Org B unaffected!
    await request(ctx.app)
      .post('/api/v1/actions/kill-switch')
      .set('Cookie', adminA.cookie)
      .set('X-CSRF-Token', adminA.csrfToken)
      .send({ enabled: true, reason: 'Freeze Org A' })
      .expect(200);

    await request(ctx.app)
      .post(`/api/v1/actions/${selfDryRun.body.actionId}/approve`)
      .set('Cookie', adminA.cookie)
      .set('X-CSRF-Token', adminA.csrfToken)
      .expect(409);

    const orgBDryRun = await request(ctx.app)
      .post('/api/v1/actions/dry-run')
      .set('Cookie', respB.cookie)
      .set('X-CSRF-Token', respB.csrfToken)
      .send({
        incidentId: 'inc-org-b',
        type: 'restart',
        params: { service: 'gateway', reason: 'Transient spike' },
      })
      .expect(200);
    const orgBApproved = await request(appWithExecutor)
      .post(`/api/v1/actions/${orgBDryRun.body.actionId}/approve`)
      .set('Cookie', adminB.cookie)
      .set('X-CSRF-Token', adminB.csrfToken)
      .send({ actionHash: orgBDryRun.body.actionHash })
      .expect(200);
    expect(orgBApproved.body.action.status).toBe('verified');
    expect(executorCalls).toHaveLength(2);
    expect(executorCalls[1]?.orgId).toBe('org-b');
  });
});
