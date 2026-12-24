import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateOpaqueToken, hashWithPepper } from '../src/lib/crypto.js';
import { ActionsService } from '../src/modules/actions/service.js';
import { ApiKeyModel } from '../src/modules/apikeys/model.js';
import { AuditLogModel } from '../src/modules/audit/model.js';
import { verifyAuditChain } from '../src/modules/audit/service.js';
import { ChatMessageModel } from '../src/modules/chat/model.js';
import { countTuneScenarios } from '../src/modules/eval/routes.js';
import { OrganizationModel } from '../src/modules/organizations/model.js';
import { UserModel } from '../src/modules/users/model.js';
import { createTestContext, type TestContext } from './helpers/testContext.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('Swarm hardening: strict orgId, fail-closed kill switch, trusted devices audit, real eval counts', () => {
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

  it('rejects sessions missing orgId instead of falling back to org-default', async () => {
    const token = generateOpaqueToken(32);
    const hash = hashWithPepper(ctx.env.SESSION_HMAC_SECRET, token);
    const csrf = generateOpaqueToken(24);
    await ctx.redis.set(
      `session:${hash}`,
      JSON.stringify({
        userId: 'user-no-org',
        firebaseUid: 'fb-no-org',
        email: 'noorg@example.test',
        name: 'No Org',
        role: 'admin',
        csrfToken: csrf,
        trustedDevice: false,
        createdAt: new Date().toISOString(),
      }),
      { ex: 3600 },
    );

    const res = await request(ctx.app)
      .get('/api/v1/auth/me')
      .set('Cookie', `${ctx.env.COOKIE_NAME}=${token}; ${ctx.env.CSRF_COOKIE_NAME}=${csrf}`)
      .expect(401);
    expect(res.body.error.code).toBe('AUTH_REQUIRED');
  });

  it('rejects API keys missing orgId instead of falling back to org-default', async () => {
    const rawKey = `opsp_${generateOpaqueToken(24)}`;
    const keyHash = hashWithPepper(ctx.env.SESSION_HMAC_SECRET, rawKey);
    await ApiKeyModel.collection.insertOne({
      name: 'Legacy Missing Org Key',
      prefix: rawKey.slice(0, 12),
      keyHash,
      scopes: ['ingest:events'],
      createdBy: 'legacy',
      createdAt: new Date(),
    });

    await request(ctx.app)
      .post('/api/v1/ingest/events')
      .set('X-API-Key', rawKey)
      .send({
        eventId: 'evt-noorg-1',
        service: 'checkout',
        kind: 'config_reload',
        severity: 'info',
        message: 'Must fail',
        timestamp: new Date().toISOString(),
      })
      .expect(401);
  });

  it('fails closed on empty orgId or DB error in ActionsService.getKillSwitchState', async () => {
    const service = new ActionsService(ctx.env, ctx.redis, ctx.queues);
    await expect(service.getKillSwitchState('')).rejects.toThrow(/orgId is required/i);

    const spy = vi.spyOn(OrganizationModel, 'findOne').mockImplementationOnce(() => {
      throw new Error('MongoDB connection lost');
    });
    try {
      await expect(service.getKillSwitchState('org-alpha')).rejects.toThrow(/MongoDB connection lost/i);
    } finally {
      spy.mockRestore();
    }
  });

  it('filters trusted devices by orgId and logs revocations to the hash-chained AuditLog', async () => {
    const session = await ctx.createAuthSession('admin');
    const userDoc = await UserModel.findById(session.userId);
    const orgId = userDoc!.orgId;

    const ownToken = generateOpaqueToken(32);
    const ownHash = hashWithPepper(ctx.env.SESSION_HMAC_SECRET, ownToken);
    const otherOrgHash = hashWithPepper(ctx.env.SESSION_HMAC_SECRET, generateOpaqueToken(32));

    await ctx.redis.set(
      `td:${ownHash}`,
      JSON.stringify({
        userId: session.userId,
        orgId,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      }),
      { ex: 86_400 },
    );
    await ctx.redis.set(
      `td:${otherOrgHash}`,
      JSON.stringify({
        userId: session.userId,
        orgId: 'org-different',
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      }),
      { ex: 86_400 },
    );
    await ctx.redis.sadd(`user_devices:${session.userId}`, ownHash, otherOrgHash);

    const listRes = await request(ctx.app)
      .get('/api/v1/auth/trusted-devices')
      .set('Cookie', `${session.cookie}; ${ctx.env.TRUSTED_DEVICE_COOKIE_NAME}=${ownToken}`)
      .expect(200);
    expect(listRes.body.items).toHaveLength(1);
    expect(listRes.body.items[0]?.id).toBe(ownHash);
    expect(listRes.body.items[0]?.current).toBe(true);

    const delRes = await request(ctx.app)
      .delete(`/api/v1/auth/trusted-devices/${ownHash}`)
      .set('Cookie', session.cookie)
      .set('X-CSRF-Token', session.csrfToken)
      .expect(200);
    expect(delRes.body.items).toHaveLength(0);

    const auditEntry = await AuditLogModel.findOne({
      orgId,
      eventType: 'auth.trusted_device.revoked',
    });
    expect(auditEntry).not.toBeNull();
    const chain = await verifyAuditChain(orgId);
    expect(chain.valid).toBe(true);
  });

  it('counts real tune scenarios and rejects empty/nonexistent scenarioIds', async () => {
    const tuneDir = path.join(REPO_ROOT, 'eval', 'scenarios', 'tune');
    const actualCount = existsSync(tuneDir)
      ? readdirSync(tuneDir).filter((f) => f.endsWith('.json')).length
      : 0;
    expect(countTuneScenarios()).toBe(actualCount);
    expect(countTuneScenarios(['does-not-exist-999'])).toBe(0);

    const operator = await ctx.createAuthSession('operator');
    const badRes = await request(ctx.app)
      .post('/api/v1/eval/runs')
      .set('Cookie', operator.cookie)
      .set('X-CSRF-Token', operator.csrfToken)
      .send({
        label: 'Invalid scenarios test',
        provider: 'recorded',
        mode: 'multi_agent',
        ragEnabled: true,
        scenarioIds: ['nonexistent-scenario-xyz'],
      })
      .expect(400);
    expect(badRes.body.error.code).toBe('EVAL_SCENARIOS_MISSING');
  });

  it('records honest local/ai-unavailable metadata when AI chat is unreachable', async () => {
    const viewer = await ctx.createAuthSession('viewer');
    const res = await request(ctx.app)
      .post('/api/v1/chat')
      .set('Cookie', viewer.cookie)
      .set('X-CSRF-Token', viewer.csrfToken)
      .send({ message: 'What is causing the latency?', timezone: 'UTC' })
      .expect(200);

    const msg = await ChatMessageModel.findById(res.body.messageId);
    expect(msg?.provider).toBe('local');
    expect(msg?.model).toBe('ai-unavailable');
  });
});
