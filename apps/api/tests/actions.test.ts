import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ActionModel } from '../src/modules/actions/model.js';
import { createTestContext, type TestContext } from './helpers/testContext.js';

describe('Remediation actions, RBAC, 15m expiry, and kill switch guards', () => {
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

  it('enforces operator vs admin approval authority on low/medium/high risk actions', async () => {
    const viewer = await ctx.createAuthSession('viewer');
    const operator = await ctx.createAuthSession('operator');
    const admin = await ctx.createAuthSession('admin');

    // Viewer cannot dry-run
    await request(ctx.app)
      .post('/api/v1/actions/dry-run')
      .set('Cookie', viewer.cookie)
      .set('X-CSRF-Token', viewer.csrfToken)
      .send({
        incidentId: 'inc-001',
        type: 'restart',
        params: { service: 'checkout', reason: 'Hung workers' },
      })
      .expect(403);

    // Operator creates low-risk restart dry-run and approves it
    const lowDryRun = await request(ctx.app)
      .post('/api/v1/actions/dry-run')
      .set('Cookie', operator.cookie)
      .set('X-CSRF-Token', operator.csrfToken)
      .send({
        incidentId: 'inc-001',
        type: 'restart',
        params: { service: 'checkout', reason: 'Hung workers' },
      })
      .expect(200);
    expect(lowDryRun.body.risk).toBe('low');

    await request(ctx.app)
      .post(`/api/v1/actions/${lowDryRun.body.actionId}/approve`)
      .set('Cookie', operator.cookie)
      .set('X-CSRF-Token', operator.csrfToken)
      .expect(200);
    expect(ctx.queues.remediations).toHaveLength(1);

    // Operator creates high-risk rollback dry-run -> operator CANNOT approve
    const highDryRun = await request(ctx.app)
      .post('/api/v1/actions/dry-run')
      .set('Cookie', operator.cookie)
      .set('X-CSRF-Token', operator.csrfToken)
      .send({
        incidentId: 'inc-001',
        type: 'rollback',
        params: { service: 'checkout', targetSha: 'abcdef123456', currentSha: '999999999999' },
      })
      .expect(200);
    expect(highDryRun.body.risk).toBe('high');
    expect(highDryRun.body.requiredRole).toBe('admin');

    const denied = await request(ctx.app)
      .post(`/api/v1/actions/${highDryRun.body.actionId}/approve`)
      .set('Cookie', operator.cookie)
      .set('X-CSRF-Token', operator.csrfToken)
      .expect(403);
    expect(denied.body.error.code).toBe('ADMIN_APPROVAL_REQUIRED');

    // Admin approves high-risk rollback -> succeeds
    const approved = await request(ctx.app)
      .post(`/api/v1/actions/${highDryRun.body.actionId}/approve`)
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrfToken)
      .expect(200);
    expect(approved.body.action.status).toBe('approved');
    expect(ctx.queues.remediations).toHaveLength(2);
  });

  it('rejects approvals after 15-minute expiry window and marks action expired', async () => {
    const admin = await ctx.createAuthSession('admin');
    const expired = await ActionModel.create({
      incidentId: 'inc-exp',
      type: 'restart',
      params: { service: 'payment', reason: 'Memory pressure' },
      risk: 'low',
      status: 'pending',
      requestedBy: 'ops@opspilot.test',
      expiresAt: new Date(Date.now() - 1000),
      rollbackPlan: 'No rollback needed',
      evidenceIds: [],
    });

    const res = await request(ctx.app)
      .post(`/api/v1/actions/${expired._id.toString()}/approve`)
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrfToken)
      .expect(409);
    expect(res.body.error.code).toBe('ACTION_EXPIRED');

    const refreshed = await ActionModel.findById(expired._id);
    expect(refreshed?.status).toBe('expired');
  });

  it('blocks approvals when global kill switch is enabled (admin-only toggle)', async () => {
    const operator = await ctx.createAuthSession('operator');
    const admin = await ctx.createAuthSession('admin');

    const dryRun = await request(ctx.app)
      .post('/api/v1/actions/dry-run')
      .set('Cookie', operator.cookie)
      .set('X-CSRF-Token', operator.csrfToken)
      .send({
        incidentId: 'inc-ks',
        type: 'restart',
        params: { service: 'gateway', reason: 'Spike' },
      })
      .expect(200);

    // Operator cannot toggle kill switch
    await request(ctx.app)
      .post('/api/v1/actions/kill-switch')
      .set('Cookie', operator.cookie)
      .set('X-CSRF-Token', operator.csrfToken)
      .send({ enabled: true, reason: 'Unauthorized toggle' })
      .expect(403);

    // Admin enables kill switch
    await request(ctx.app)
      .post('/api/v1/actions/kill-switch')
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ enabled: true, reason: 'Freeze during change window' })
      .expect(200);

    // Approval blocked by kill switch
    const blocked = await request(ctx.app)
      .post(`/api/v1/actions/${dryRun.body.actionId}/approve`)
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrfToken)
      .expect(409);
    expect(blocked.body.error.code).toBe('KILL_SWITCH_ACTIVE');

    // Reject still works cleanly
    const rejected = await request(ctx.app)
      .post(`/api/v1/actions/${dryRun.body.actionId}/reject`)
      .set('Cookie', operator.cookie)
      .set('X-CSRF-Token', operator.csrfToken)
      .send({ reason: 'Deferring until window closes' })
      .expect(200);
    expect(rejected.body.action.status).toBe('rejected');
  });
});
