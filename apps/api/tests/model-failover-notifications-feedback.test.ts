import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generateApiKey } from '../src/lib/crypto.js';
import { ApiKeyModel } from '../src/modules/apikeys/model.js';
import { AiServiceBridge } from '../src/modules/ai/bridge.js';
import { AuditLogModel } from '../src/modules/audit/model.js';
import { verifyAuditChain } from '../src/modules/audit/service.js';
import { RootCauseFeedbackModel } from '../src/modules/feedback/model.js';
import { IncidentModel } from '../src/modules/incidents/model.js';
import { KnowledgeDocModel } from '../src/modules/knowledge/model.js';
import {
  createNotificationMailer,
  NotificationService,
} from '../src/modules/notifications/service.js';
import { OrganizationModel } from '../src/modules/organizations/model.js';
import { UserModel } from '../src/modules/users/model.js';
import { createTestContext, type TestContext } from './helpers/testContext.js';

describe('Wave 5: Model Failover Admin API, Incident Notifications & Root-Cause Feedback', () => {
  let ctx: TestContext;
  let aiServer: HttpServer;
  let aiUrl: string;
  let aiReachable = true;
  const aiCalls: Array<{ method: string; url: string; body: Record<string, unknown> }> = [];
  let investigateSwitches: Array<Record<string, unknown>> = [];

  beforeAll(async () => {
    aiServer = createServer((req, res) => {
      if (!aiReachable) {
        req.socket.destroy();
        return;
      }
      let raw = '';
      req.on('data', (chunk) => {
        raw += String(chunk);
      });
      req.on('end', () => {
        const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        aiCalls.push({ method: req.method ?? 'GET', url: req.url ?? '', body });
        res.setHeader('Content-Type', 'application/json');

        if (req.url === '/internal/models/health' && req.method === 'GET') {
          res.end(
            JSON.stringify({
              models: [
                {
                  key: 'groq:llama-3.3-70b-versatile',
                  provider: 'groq',
                  model: 'llama-3.3-70b-versatile',
                  roles: ['planner', 'synthesizer'],
                  status: 'active',
                  tier: 'free',
                  manualOverrideRoles: [],
                  requestCount: 12,
                  errorCount: 0,
                  totalTokens: 4200,
                  avgLatencyMs: 310,
                  lastLatencyMs: 290,
                  lastError: null,
                  lastStatusCode: 200,
                  lastCheckedAt: '2026-12-30T12:00:00.000Z',
                  cooldownUntil: null,
                  retiredReason: null,
                  probeResult: {
                    structuredOutputOk: true,
                    citationOk: true,
                    injectionResistOk: true,
                    verified: true,
                    latencyMs: 290,
                    error: null,
                    verifiedAt: '2026-12-30T12:00:00.000Z',
                  },
                  discovered: false,
                },
              ],
              recentSwitches: [],
              roleLists: {
                planner: [{ provider: 'groq', model: 'llama-3.3-70b-versatile' }],
              },
              overrides: {},
              catalogLastSyncedAt: '2026-12-30T12:00:00.000Z',
              syncIntervalSeconds: 86400,
            }),
          );
          return;
        }

        if (req.url === '/internal/models/test' && req.method === 'POST') {
          res.end(
            JSON.stringify({
              provider: body['provider'],
              model: body['model'],
              probe: {
                structuredOutputOk: true,
                citationOk: true,
                injectionResistOk: true,
                verified: true,
                latencyMs: 145,
                error: null,
                verifiedAt: '2026-12-30T12:05:00.000Z',
              },
              entry: null,
            }),
          );
          return;
        }

        if (req.url === '/internal/models/override' && req.method === 'POST') {
          res.end(
            JSON.stringify({
              models: [],
              recentSwitches: [],
              roleLists: {},
              overrides: body['provider']
                ? {
                    [String(body['role'])]: {
                      provider: body['provider'],
                      model: body['model'],
                      reason: body['reason'] ?? 'manual',
                      updatedAt: '2026-12-30T12:06:00.000Z',
                    },
                  }
                : {},
              catalogLastSyncedAt: '2026-12-30T12:00:00.000Z',
              syncIntervalSeconds: 86400,
            }),
          );
          return;
        }

        if (req.url === '/internal/models/sync' && req.method === 'POST') {
          res.end(
            JSON.stringify({
              models: [],
              recentSwitches: [],
              roleLists: {},
              overrides: {},
              catalogLastSyncedAt: '2026-12-30T12:10:00.000Z',
              syncIntervalSeconds: 86400,
            }),
          );
          return;
        }

        if (req.url === '/internal/investigate' && req.method === 'POST') {
          res.end(
            JSON.stringify({
              verdict: 'fault',
              inconclusive: false,
              rootCause: 'Payment upstream timeout',
              confidence: 0.85,
              summary: 'Investigated with automatic failover.',
              evidence: [],
              hypotheses: [],
              agentSteps: [],
              proposedAction: { type: 'none', risk: 'low', params: {} },
              modelSwitches: investigateSwitches,
            }),
          );
          return;
        }

        if (req.url === '/internal/knowledge/ingest' && req.method === 'POST') {
          res.end(
            JSON.stringify({
              docId: body['docId'],
              orgId: body['orgId'],
              chunkCount: 2,
            }),
          );
          return;
        }

        res.statusCode = 404;
        res.end(JSON.stringify({ error: 'not found' }));
      });
    });

    await new Promise<void>((resolve) => {
      aiServer.listen(0, '127.0.0.1', () => {
        const port = (aiServer.address() as AddressInfo).port;
        aiUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    ctx = await createTestContext({
      envOverrides: {
        AI_SERVICE_URL: aiUrl,
        NOTIFICATION_DEDUP_SECONDS: '900',
        NOTIFICATION_MAX_PER_HOUR: '3',
        WEB_APP_URL: 'https://ops.example.com',
      },
    });
  });

  beforeEach(async () => {
    await ctx.resetDb();
    const keys = ctx.redis.snapshotKeys();
    if (keys.length > 0) {
      await ctx.redis.del(...keys);
    }
    aiReachable = true;
    aiCalls.length = 0;
    investigateSwitches = [];
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => aiServer.close(() => resolve()));
    await ctx.close();
  });

  it('enforces admin-only RBAC on /api/v1/models/* and handles AI unavailability with 502', async () => {
    const viewer = await ctx.createAuthSession('viewer');
    const responder = await ctx.createAuthSession('responder');
    const approver = await ctx.createAuthSession('approver');
    const admin = await ctx.createAuthSession('admin');

    for (const user of [viewer, responder, approver]) {
      const getRes = await request(ctx.app)
        .get('/api/v1/models/health')
        .set('Cookie', user.cookie);
      expect(getRes.status).toBe(403);

      const testRes = await request(ctx.app)
        .post('/api/v1/models/test')
        .set('Cookie', user.cookie)
        .set('x-csrf-token', user.csrfToken)
        .send({ provider: 'groq', model: 'llama-3.3-70b-versatile' });
      expect(testRes.status).toBe(403);

      const overrideRes = await request(ctx.app)
        .post('/api/v1/models/override')
        .set('Cookie', user.cookie)
        .set('x-csrf-token', user.csrfToken)
        .send({ role: 'planner', provider: 'ollama', model: 'llama3.2' });
      expect(overrideRes.status).toBe(403);

      const syncRes = await request(ctx.app)
        .post('/api/v1/models/sync')
        .set('Cookie', user.cookie)
        .set('x-csrf-token', user.csrfToken)
        .send({});
      expect(syncRes.status).toBe(403);
    }

    const okHealth = await request(ctx.app)
      .get('/api/v1/models/health')
      .set('Cookie', admin.cookie);
    expect(okHealth.status).toBe(200);
    expect(okHealth.body.models).toHaveLength(1);
    expect(okHealth.body.models[0].key).toBe('groq:llama-3.3-70b-versatile');

    aiReachable = false;
    const downRes = await request(ctx.app)
      .get('/api/v1/models/health')
      .set('Cookie', admin.cookie);
    expect(downRes.status).toBe(502);
    expect(downRes.body.error.code).toBe('AI_SERVICE_UNAVAILABLE');
  });

  it('audits model test, override, sync, and investigation modelSwitches with admin notifications', async () => {
    const admin = await ctx.createAuthSession('admin', 'sec-admin@opspilot.test');

    const testRes = await request(ctx.app)
      .post('/api/v1/models/test')
      .set('Cookie', admin.cookie)
      .set('x-csrf-token', admin.csrfToken)
      .send({ provider: 'groq', model: 'llama-3.3-70b-versatile', role: 'planner' });
    expect(testRes.status).toBe(200);
    expect(testRes.body.probe.verified).toBe(true);

    const overrideRes = await request(ctx.app)
      .post('/api/v1/models/override')
      .set('Cookie', admin.cookie)
      .set('x-csrf-token', admin.csrfToken)
      .send({
        role: 'planner',
        provider: 'nvidia',
        model: 'meta/llama-3.1-70b-instruct',
        reason: 'Pinning due to token gsk_1234567890abcdefghijklmnop leak test',
      });
    expect(overrideRes.status).toBe(200);
    expect(overrideRes.body.overrides.planner.provider).toBe('nvidia');

    const syncRes = await request(ctx.app)
      .post('/api/v1/models/sync')
      .set('Cookie', admin.cookie)
      .set('x-csrf-token', admin.csrfToken)
      .send({});
    expect(syncRes.status).toBe(200);

    // Also test AiServiceBridge.runInvestigation recording modelSwitches
    const incident = await IncidentModel.create({
      orgId: 'org-default',
      title: 'Checkout 5xx burst',
      severity: 'high',
      status: 'open',
      services: ['checkout'],
      startedAt: new Date(),
      alertCount: 2,
    });
    investigateSwitches = [
      {
        id: 'sw-1',
        role: 'logs',
        fromProvider: 'groq',
        fromModel: 'llama-3.1-8b-instant',
        toProvider: 'nvidia',
        toModel: 'meta/llama-3.1-8b-instruct',
        reason: 'retired_404',
        statusCode: 404,
        detail: 'Model retired; Authorization: Bearer secretTokenValue12345',
        timestamp: '2026-12-30T12:12:00.000Z',
      },
      {
        id: 'sw-2',
        role: 'metrics',
        fromProvider: 'groq',
        fromModel: 'mixtral-8x7b',
        toProvider: 'ollama',
        toModel: 'qwen2.5:7b',
        reason: 'temporary_429',
        statusCode: 429,
        detail: 'Rate limited on Groq',
        timestamp: '2026-12-30T12:12:05.000Z',
      },
    ];

    const notificationService = new NotificationService(
      ctx.env,
      ctx.redis,
      ctx.notificationMailer,
    );
    const bridge = new AiServiceBridge(ctx.env, undefined, undefined, notificationService);
    const invResult = await bridge.runInvestigation({
      orgId: 'org-default',
      incidentId: incident._id.toString(),
    });
    expect(invResult).not.toBeNull();

    const auditDocs = await AuditLogModel.find({ orgId: 'org-default' })
      .sort({ createdAt: 1, _id: 1 })
      .lean();
    const eventTypes = auditDocs.map((d) => d.eventType);
    expect(eventTypes).toContain('model.health.tested');
    expect(eventTypes).toContain('model.override.changed');
    expect(eventTypes).toContain('model.catalog.synced');
    expect(eventTypes.filter((e) => e === 'model.failover.switched')).toHaveLength(2);

    const verification = await verifyAuditChain('org-default');
    expect(verification.valid).toBe(true);

    // 1 override notification + 2 failover switch notifications to admin
    expect(ctx.notificationMailer.sent).toHaveLength(3);
    for (const email of ctx.notificationMailer.sent) {
      expect(email.type).toBe('model_switch');
      expect(email.to).toEqual(['sec-admin@opspilot.test']);
      expect(email.text).toContain('https://ops.example.com/models');
      expect(email.text).not.toContain('gsk_1234567890abcdefghijklmnop');
      expect(email.text).not.toContain('secretTokenValue12345');
    }
  });

  it('sends redacted informational notifications for critical_incident, pending_approval, model_switch with Redis dedup & hourly rate limit', async () => {
    // Verify console notification transport is strictly forbidden in production
    expect(() =>
      createNotificationMailer(
        {
          NODE_ENV: 'production',
          OTP_EMAIL_TRANSPORT: 'console',
          SMTP_HOST: 'smtp.example.com',
          SMTP_PORT: 465,
          SMTP_SECURE: true,
          SMTP_USER: 'u',
          SMTP_PASS: 'p',
          SMTP_FROM: 'OpsPilot <no-reply@example.com>',
        },
        pino({ level: 'silent' }),
      ),
    ).toThrow(/forbidden/i);

    await OrganizationModel.create({
      name: 'Org Alpha',
      slug: 'org-default',
      customRedactionPatterns: ['TOP_SECRET_TENANT_KEY_[0-9]+'],
    });

    await ctx.createAuthSession('viewer', 'viewer@opspilot.test', 'org-default');
    const responder = await ctx.createAuthSession('responder', 'responder@opspilot.test', 'org-default');
    await ctx.createAuthSession('approver', 'approver@opspilot.test', 'org-default');
    await ctx.createAuthSession('admin', 'admin@opspilot.test', 'org-default');
    // User in another org must NEVER receive org-default emails
    await ctx.createAuthSession('admin', 'other-org-admin@opspilot.test', 'org-other');

    // 1. Critical incident via alert ingest path
    const apiKeyPair = generateApiKey(ctx.env.SESSION_HMAC_SECRET);
    await ApiKeyModel.create({
      orgId: 'org-default',
      name: 'Ingest Key',
      prefix: apiKeyPair.prefix,
      keyHash: apiKeyPair.keyHash,
      scopes: ['ingest:alerts'],
      createdBy: responder.userId,
    });

    const ingestRes = await request(ctx.app)
      .post('/api/v1/ingest/alerts')
      .set('x-api-key', apiKeyPair.plaintextKey)
      .send({
        source: 'alertmanager',
        alerts: [
          {
            fingerprint: 'fp-crit-1',
            service: 'payment',
            signal: 'metric',
            severity: 'critical',
            category: 'error_rate',
            value: 0.95,
            summary:
              'Payment down password=SuperSecret99 nvapi-abcdef1234567890abcd TOP_SECRET_TENANT_KEY_42',
            startsAt: '2026-12-30T12:00:00.000Z',
          },
        ],
      });
    expect(ingestRes.status).toBe(202);

    expect(ctx.notificationMailer.sent).toHaveLength(1);
    const critMail = ctx.notificationMailer.sent[0]!;
    expect(critMail.type).toBe('critical_incident');
    expect(critMail.to.sort()).toEqual(['admin@opspilot.test', 'responder@opspilot.test']);
    expect(critMail.text).toMatch(/https:\/\/ops\.example\.com\/incidents\/[a-f0-9]+/);
    expect(critMail.text).not.toContain('SuperSecret99');
    expect(critMail.text).not.toContain('nvapi-abcdef1234567890abcd');
    expect(critMail.text).not.toContain('TOP_SECRET_TENANT_KEY_42');
    expect(critMail.text).not.toContain('actionHash');
    expect(critMail.text).not.toContain('/approve');

    // 2. Pending approval via dry-run
    const incident = await IncidentModel.findOne({ orgId: 'org-default' });
    expect(incident).not.toBeNull();
    const dryRunRes = await request(ctx.app)
      .post('/api/v1/actions/dry-run')
      .set('Cookie', responder.cookie)
      .set('x-csrf-token', responder.csrfToken)
      .send({
        incidentId: incident!._id.toString(),
        type: 'restart',
        params: {
          service: 'payment',
          reason: 'Restart after secret=LeakValue1234',
        },
      });
    expect(dryRunRes.status).toBe(200);
    expect(dryRunRes.body.actionHash).toBeTruthy();

    expect(ctx.notificationMailer.sent).toHaveLength(2);
    const approvalMail = ctx.notificationMailer.sent[1]!;
    expect(approvalMail.type).toBe('pending_approval');
    expect(approvalMail.to.sort()).toEqual(['admin@opspilot.test', 'approver@opspilot.test']);
    expect(approvalMail.text).toContain('https://ops.example.com/approvals');
    // Strict security invariant: no approval tokens, no one-click approve URLs, no actionHash, no secrets!
    expect(approvalMail.text).not.toContain(dryRunRes.body.actionHash);
    expect(approvalMail.text).not.toContain('/approve');
    expect(approvalMail.text).not.toContain('/execute');
    expect(approvalMail.text).not.toContain('totp');
    expect(approvalMail.text).not.toContain('LeakValue1234');

    // 3. Redis deduplication suppresses duplicate model_switch emails within TTL, then allows after TTL
    const notifService = new NotificationService(ctx.env, ctx.redis, ctx.notificationMailer);
    const swPayload = {
      orgId: 'org-default',
      role: 'planner',
      fromProvider: 'groq',
      fromModel: 'm1',
      toProvider: 'nvidia',
      toModel: 'm2',
      reason: 'retired_404',
      statusCode: 404,
      detail: 'Not found',
    };
    const first = await notifService.notifyModelSwitch(swPayload);
    expect(first.sent).toBe(true);
    const dup = await notifService.notifyModelSwitch(swPayload);
    expect(dup).toEqual({ sent: false, reason: 'deduplicated' });

    // Advance past 900s dedup window -> allowed again (count 2 of max 3/hr)
    ctx.redis.advanceMs(901_000);
    const afterDedup = await notifService.notifyModelSwitch(swPayload);
    expect(afterDedup.sent).toBe(true);

    // Count 3 of max 3/hr with distinct key
    const third = await notifService.notifyModelSwitch({ ...swPayload, toModel: 'm3' });
    expect(third.sent).toBe(true);

    // Count 4 exceeds NOTIFICATION_MAX_PER_HOUR=3 -> rate limited
    const fourth = await notifService.notifyModelSwitch({ ...swPayload, toModel: 'm4' });
    expect(fourth).toEqual({ sent: false, reason: 'rate_limited' });

    // Confirm admin-only recipient on model_switch
    const modelMails = ctx.notificationMailer.sent.filter((m) => m.type === 'model_switch');
    expect(modelMails).toHaveLength(3);
    for (const m of modelMails) {
      expect(m.to).toEqual(['admin@opspilot.test']);
    }

    // Check viewer never received any notification email
    for (const m of ctx.notificationMailer.sent) {
      expect(m.to).not.toContain('viewer@opspilot.test');
      expect(m.to).not.toContain('other-org-admin@opspilot.test');
    }
  });

  it('enforces root-cause feedback RBAC, no auto-KB insert, explicit human confirmation + AI ingest, audit chain, and cross-org isolation', async () => {
    const viewer = await ctx.createAuthSession('viewer', 'viewer-fb@opspilot.test', 'org-a');
    const responder = await ctx.createAuthSession('responder', 'resp-fb@opspilot.test', 'org-a');
    const approver = await ctx.createAuthSession('approver', 'approver-fb@opspilot.test', 'org-a');
    const orgBAdmin = await ctx.createAuthSession('admin', 'admin-b@opspilot.test', 'org-b');

    const incident = await IncidentModel.create({
      orgId: 'org-a',
      title: 'Checkout database saturation',
      severity: 'high',
      status: 'investigating',
      services: ['checkout', 'payment'],
      startedAt: new Date(),
      rootCause: 'Predicted: payment TLS handshake stall',
      alertCount: 4,
    });
    const incId = incident._id.toString();

    // Viewer cannot submit feedback (403)
    const viewerPost = await request(ctx.app)
      .post(`/api/v1/incidents/${incId}/feedback`)
      .set('Cookie', viewer.cookie)
      .set('x-csrf-token', viewer.csrfToken)
      .send({
        verdict: 'wrong',
        actualRootCause: 'Connection pool leak in checkout v1.8',
        notes: 'Confirmed in metrics',
      });
    expect(viewerPost.status).toBe(403);

    // Responder submits wrong verdict + real cause containing a secret -> saved unconfirmed, NOT in KB
    const submitRes = await request(ctx.app)
      .post(`/api/v1/incidents/${incId}/feedback`)
      .set('Cookie', responder.cookie)
      .set('x-csrf-token', responder.csrfToken)
      .send({
        verdict: 'wrong',
        actualRootCause: 'Checkout pool leak triggered by password=LeakPass123',
        notes: 'Saw sk-secretkeyvalue1234567890 in debug logs',
      });
    expect(submitRes.status).toBe(201);
    const fb = submitRes.body.feedback;
    expect(fb.confirmedForKnowledge).toBe(false);
    expect(fb.knowledgeDocId).toBeNull();
    expect(fb.actualRootCause).not.toContain('LeakPass123');
    expect(fb.notes).not.toContain('sk-secretkeyvalue1234567890');

    // NO auto-KB insertion and NO AI ingest call yet
    expect(await KnowledgeDocModel.countDocuments({ orgId: 'org-a' })).toBe(0);
    expect(aiCalls.filter((c) => c.url === '/internal/knowledge/ingest')).toHaveLength(0);

    // Responder cannot confirm for KB (403)
    const respConfirm = await request(ctx.app)
      .post(`/api/v1/incidents/${incId}/feedback/${fb.id}/confirm-knowledge`)
      .set('Cookie', responder.cookie)
      .set('x-csrf-token', responder.csrfToken)
      .send({});
    expect(respConfirm.status).toBe(403);

    // Cross-org isolation: org-b admin gets 404 on GET, POST feedback, and POST confirm-knowledge
    const crossGet = await request(ctx.app)
      .get(`/api/v1/incidents/${incId}/feedback`)
      .set('Cookie', orgBAdmin.cookie);
    expect(crossGet.status).toBe(404);

    const crossPost = await request(ctx.app)
      .post(`/api/v1/incidents/${incId}/feedback`)
      .set('Cookie', orgBAdmin.cookie)
      .set('x-csrf-token', orgBAdmin.csrfToken)
      .send({ verdict: 'correct', actualRootCause: 'Cross tenant probe' });
    expect(crossPost.status).toBe(404);

    const crossConfirm = await request(ctx.app)
      .post(`/api/v1/incidents/${incId}/feedback/${fb.id}/confirm-knowledge`)
      .set('Cookie', orgBAdmin.cookie)
      .set('x-csrf-token', orgBAdmin.csrfToken)
      .send({});
    expect(crossConfirm.status).toBe(404);

    // Approver explicitly confirms -> creates redacted KnowledgeDoc + calls AI ingest scoped by orgId
    const confirmRes = await request(ctx.app)
      .post(`/api/v1/incidents/${incId}/feedback/${fb.id}/confirm-knowledge`)
      .set('Cookie', approver.cookie)
      .set('x-csrf-token', approver.csrfToken)
      .send({});
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.feedback.confirmedForKnowledge).toBe(true);
    expect(confirmRes.body.feedback.confirmedBy).toBe('approver-fb@opspilot.test');
    expect(confirmRes.body.knowledgeDocId).toBeTruthy();
    expect(confirmRes.body.chunkCount).toBe(2);

    const kbDoc = await KnowledgeDocModel.findById(confirmRes.body.knowledgeDocId).lean();
    expect(kbDoc).not.toBeNull();
    expect(kbDoc?.orgId).toBe('org-a');
    expect(kbDoc?.kind).toBe('postmortem');
    expect(kbDoc?.tags).toEqual(['verified-feedback']);
    expect(kbDoc?.sourcePath).toBe(`feedback/${fb.id}.md`);

    const ingestCalls = aiCalls.filter((c) => c.url === '/internal/knowledge/ingest');
    expect(ingestCalls).toHaveLength(1);
    expect(ingestCalls[0]?.body['orgId']).toBe('org-a');
    expect(ingestCalls[0]?.body['docId']).toBe(confirmRes.body.knowledgeDocId);
    expect(String(ingestCalls[0]?.body['content'])).not.toContain('LeakPass123');
    expect(String(ingestCalls[0]?.body['content'])).not.toContain('sk-secretkeyvalue1234567890');

    // GET feedback returns the confirmed item
    const listRes = await request(ctx.app)
      .get(`/api/v1/incidents/${incId}/feedback`)
      .set('Cookie', viewer.cookie);
    expect(listRes.status).toBe(200);
    expect(listRes.body.items).toHaveLength(1);
    expect(listRes.body.items[0].confirmedForKnowledge).toBe(true);

    // Re-confirming returns 409
    const doubleConfirm = await request(ctx.app)
      .post(`/api/v1/incidents/${incId}/feedback/${fb.id}/confirm-knowledge`)
      .set('Cookie', approver.cookie)
      .set('x-csrf-token', approver.csrfToken)
      .send({});
    expect(doubleConfirm.status).toBe(409);

    // Verify stored feedback document and AuditLog hash chain
    const storedFb = await RootCauseFeedbackModel.findById(fb.id).lean();
    expect(storedFb?.confirmedForKnowledge).toBe(true);

    const auditDocs = await AuditLogModel.find({ orgId: 'org-a' }).lean();
    expect(auditDocs.map((d) => d.eventType)).toEqual(
      expect.arrayContaining(['feedback.submitted', 'feedback.knowledge.confirmed']),
    );
    const chain = await verifyAuditChain('org-a');
    expect(chain.valid).toBe(true);

    // Ensure unused UserModel import isn't flagged if referenced
    expect(await UserModel.countDocuments({ orgId: 'org-a' })).toBe(3);
  });
});
