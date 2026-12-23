import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  HealthProbeSchema,
  IncidentDetailResponseSchema,
  KnowledgeSearchResponseSchema,
  OverviewMetricsResponseSchema,
  TopologyResponseSchema,
} from '@opspilot/shared';
import { IncidentModel } from '../src/modules/incidents/model.js';
import { PostmortemModel } from '../src/modules/postmortems/model.js';
import { ServiceModel } from '../src/modules/services/model.js';
import { createTestContext, type TestContext } from './helpers/testContext.js';

describe('CRUD modules, health probes, Swagger docs, and Markdown export', () => {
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

  it('serves /health/live, /health/ready, and Swagger UI at /api/v1/docs', async () => {
    const live = await request(ctx.app).get('/health/live').expect(200);
    expect(HealthProbeSchema.parse(live.body).status).toBe('ok');

    const ready = await request(ctx.app).get('/health/ready').expect(200);
    const parsed = HealthProbeSchema.parse(ready.body);
    expect(parsed.checks).toEqual({ mongo: 'up', redis: 'up' });

    const docs = await request(ctx.app).get('/api/v1/docs/').expect(200);
    expect(docs.text).toContain('OpsPilot API Docs');
  });

  it('serves overview, services, topology with blast radius, and incident lifecycle routes', async () => {
    const operator = await ctx.createAuthSession('operator');
    await ServiceModel.create([
      {
        name: 'gateway',
        owner: 'platform',
        tier: 'tier-0',
        dependencies: ['checkout'],
        repo: 'https://github.com/example/gateway',
        healthStatus: 'degraded',
      },
      {
        name: 'checkout',
        owner: 'commerce',
        tier: 'tier-0',
        dependencies: [],
        repo: 'https://github.com/example/checkout',
        healthStatus: 'healthy',
      },
    ]);

    const inc = await IncidentModel.create({
      title: 'Checkout p95 latency spike',
      severity: 'high',
      status: 'open',
      services: ['gateway', 'checkout'],
      startedAt: new Date(Date.now() - 60_000),
      detectedAt: new Date(),
      alertCount: 5,
    });

    const overview = await request(ctx.app)
      .get('/api/v1/overview')
      .set('Cookie', operator.cookie);
    expect(overview.status, JSON.stringify(overview.body)).toBe(200);
    const ov = OverviewMetricsResponseSchema.parse(overview.body);
    expect(ov.totalServices).toBe(2);
    expect(ov.healthyServices).toBe(1);
    expect(ov.openIncidents).toBe(1);

    const topology = await request(ctx.app)
      .get('/api/v1/topology')
      .set('Cookie', operator.cookie)
      .expect(200);
    const topo = TopologyResponseSchema.parse(topology.body);
    expect(topo.nodes).toHaveLength(2);
    expect(topo.edges).toHaveLength(1);
    expect(topo.edges[0]?.inBlastRadius).toBe(true);

    const searchRes = await request(ctx.app)
      .get('/api/v1/incidents?search=latency')
      .set('Cookie', operator.cookie)
      .expect(200);
    expect(searchRes.body.items).toHaveLength(1);

    const timelineRes = await request(ctx.app)
      .get(`/api/v1/incidents/${inc._id.toString()}/timeline`)
      .set('Cookie', operator.cookie)
      .expect(200);
    expect(Array.isArray(timelineRes.body.items)).toBe(true);

    const detail = await request(ctx.app)
      .get(`/api/v1/incidents/${inc._id.toString()}`)
      .set('Cookie', operator.cookie)
      .expect(200);
    expect(IncidentDetailResponseSchema.parse(detail.body).incident.id).toBe(inc._id.toString());

    await request(ctx.app)
      .post(`/api/v1/incidents/${inc._id.toString()}/reinvestigate`)
      .set('Cookie', operator.cookie)
      .set('X-CSRF-Token', operator.csrfToken)
      .expect(202);
    expect(ctx.queues.investigations).toHaveLength(1);

    const resolved = await request(ctx.app)
      .post(`/api/v1/incidents/${inc._id.toString()}/resolve`)
      .set('Cookie', operator.cookie)
      .set('X-CSRF-Token', operator.csrfToken)
      .send({ resolutionSummary: 'Rolled back checkout to healthy commit' })
      .expect(200);
    expect(resolved.body.incident.status).toBe('resolved');
  });

  it('supports postmortem editing, Markdown export, chat history, knowledge no-match, and eval queue', async () => {
    const operator = await ctx.createAuthSession('operator');
    const pm = await PostmortemModel.create({
      incidentId: 'inc-pm-1',
      title: 'Checkout Latency Regression',
      summary: 'Latency spiked after deploy.',
      impact: 'Checkout 5xx rose for 8 minutes.',
      rootCause: 'Connection pool exhaustion.',
      timeline: [],
      evidenceIds: ['ev-1'],
      actionsTaken: ['Rolled back deploy'],
      followUps: [],
      lessonsLearned: ['Add pool saturation alert'],
      status: 'draft',
    });

    const edited = await request(ctx.app)
      .patch(`/api/v1/postmortems/${pm._id.toString()}`)
      .set('Cookie', operator.cookie)
      .set('X-CSRF-Token', operator.csrfToken)
      .send({ status: 'reviewed', summary: 'Updated blameless summary.' })
      .expect(200);
    expect(edited.body.status).toBe('reviewed');

    const md = await request(ctx.app)
      .get(`/api/v1/postmortems/${pm._id.toString()}/export`)
      .set('Cookie', operator.cookie)
      .expect(200);
    expect(md.headers['content-type']).toContain('text/markdown');
    expect(md.text).toContain('# Checkout Latency Regression');
    expect(md.text).toContain('Updated blameless summary.');

    // Knowledge search returns explicit noRelevantMatch=true without fabricating citations
    const kb = await request(ctx.app)
      .post('/api/v1/knowledge/search')
      .set('Cookie', operator.cookie)
      .set('X-CSRF-Token', operator.csrfToken)
      .send({ query: 'checkout rollback runbook' })
      .expect(200);
    const kbParsed = KnowledgeSearchResponseSchema.parse(kb.body);
    expect(kbParsed.noRelevantMatch).toBe(true);
    expect(kbParsed.citations).toEqual([]);

    // Chat persists user & honest assistant message
    const chat = await request(ctx.app)
      .post('/api/v1/chat')
      .set('Cookie', operator.cookie)
      .set('X-CSRF-Token', operator.csrfToken)
      .send({ message: 'What caused the spike?', timezone: 'Asia/Kolkata' })
      .expect(200);
    const history = await request(ctx.app)
      .get(`/api/v1/chat/${chat.body.sessionId}`)
      .set('Cookie', operator.cookie)
      .expect(200);
    expect(history.body.messages).toHaveLength(2);
    expect(history.body.messages[0]?.timezone).toBe('Asia/Kolkata');

    // Eval queue creates honest queued run (zero fabricated accuracy)
    const evalRes = await request(ctx.app)
      .post('/api/v1/eval/runs')
      .set('Cookie', operator.cookie)
      .set('X-CSRF-Token', operator.csrfToken)
      .send({ label: 'Wave 1 baseline check', provider: 'recorded', mode: 'multi_agent' })
      .expect(202);
    expect(evalRes.body.run.status).toBe('queued');
    expect(evalRes.body.run.metrics.top1Accuracy).toBe(0);
  });

  it('allows admin to update user roles and read audit logs', async () => {
    const admin = await ctx.createAuthSession('admin');
    const viewer = await ctx.createAuthSession('viewer');

    const updated = await request(ctx.app)
      .patch(`/api/v1/users/${viewer.userId}/role`)
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ role: 'operator' })
      .expect(200);
    expect(updated.body.user.role).toBe('operator');

    const audit = await request(ctx.app)
      .get('/api/v1/audit?eventType=user.role.updated')
      .set('Cookie', admin.cookie)
      .expect(200);
    expect(audit.body.items.length).toBeGreaterThanOrEqual(1);
  });
});
