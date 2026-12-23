import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ActionModel } from '../src/modules/actions/model.js';
import { AlertModel } from '../src/modules/alerts/model.js';
import { AuditLogModel } from '../src/modules/audit/model.js';
import { recordAudit, verifyAuditChain } from '../src/modules/audit/service.js';
import { ChatMessageModel } from '../src/modules/chat/model.js';
import { DeploymentModel } from '../src/modules/deployments/model.js';
import { IncidentModel } from '../src/modules/incidents/model.js';
import { KnowledgeDocModel } from '../src/modules/knowledge/model.js';
import { OrganizationModel } from '../src/modules/organizations/model.js';
import { PostmortemModel } from '../src/modules/postmortems/model.js';
import { UserModel } from '../src/modules/users/model.js';
import { generateOpaqueToken, hashWithPepper } from '../src/lib/crypto.js';
import { computeWebhookSignatureHeader } from '../src/modules/ingest/auth.js';
import { createTestContext, type TestContext } from './helpers/testContext.js';
import type { Role } from '@opspilot/shared';

async function createOrgSession(ctx: TestContext, orgId: string, role: Role, email: string) {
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
    email: user.email,
    role: user.role,
    cookie: `${ctx.env.COOKIE_NAME}=${sessionToken}; ${ctx.env.CSRF_COOKIE_NAME}=${csrfToken}`,
    csrfToken,
  };
}

describe('Wave 2: Multi-tenant orgId isolation, redaction, hash-chained audit, and invitations', () => {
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

  it('enforces strict cross-org 404 isolation across incidents, actions, audit, knowledge, and postmortems', async () => {
    const orgAAdmin = await createOrgSession(ctx, 'org-alpha', 'admin', 'admin@alpha.test');
    const orgBAdmin = await createOrgSession(ctx, 'org-beta', 'admin', 'admin@beta.test');

    const incA = await IncidentModel.create({
      orgId: 'org-alpha',
      title: 'Alpha checkout failure',
      severity: 'critical',
      status: 'open',
      services: ['checkout'],
      startedAt: new Date(),
      alertCount: 1,
    });
    const actA = await ActionModel.create({
      orgId: 'org-alpha',
      incidentId: incA._id.toString(),
      type: 'restart',
      params: { service: 'checkout', reason: 'Hung' },
      risk: 'low',
      status: 'pending',
      requestedBy: orgAAdmin.email,
      expiresAt: new Date(Date.now() + 300_000),
      rollbackPlan: 'Revert',
    });
    const pmA = await PostmortemModel.create({
      orgId: 'org-alpha',
      incidentId: incA._id.toString(),
      title: 'Alpha Postmortem',
      summary: 'Internal alpha summary',
      impact: 'Checkout 5xx',
      rootCause: 'Bad config',
    });
    await KnowledgeDocModel.create({
      orgId: 'org-alpha',
      title: 'Alpha Private Runbook',
      kind: 'runbook',
      sourcePath: 'alpha/runbook.md',
      chunkCount: 3,
      checksum: 'checksum12345678',
    });
    await recordAudit({
      orgId: 'org-alpha',
      actorId: orgAAdmin.userId,
      actorRole: 'admin',
      eventType: 'alpha.secret_event',
      resourceType: 'incident',
      resourceId: incA._id.toString(),
      outcome: 'succeeded',
    });

    // Org B cannot see or access Org A records (returns 404 on direct ID lookup, empty on list)
    const incListB = await request(ctx.app)
      .get('/api/v1/incidents')
      .set('Cookie', orgBAdmin.cookie)
      .expect(200);
    expect(incListB.body.items).toHaveLength(0);

    await request(ctx.app)
      .get(`/api/v1/incidents/${incA._id.toString()}`)
      .set('Cookie', orgBAdmin.cookie)
      .expect(404);

    await request(ctx.app)
      .post(`/api/v1/actions/${actA._id.toString()}/approve`)
      .set('Cookie', orgBAdmin.cookie)
      .set('X-CSRF-Token', orgBAdmin.csrfToken)
      .expect(404);

    await request(ctx.app)
      .get(`/api/v1/postmortems/${pmA._id.toString()}`)
      .set('Cookie', orgBAdmin.cookie)
      .expect(404);

    const kbListB = await request(ctx.app)
      .get('/api/v1/knowledge')
      .set('Cookie', orgBAdmin.cookie)
      .expect(200);
    expect(kbListB.body.items).toHaveLength(0);

    const auditListB = await request(ctx.app)
      .get('/api/v1/audit')
      .set('Cookie', orgBAdmin.cookie)
      .expect(200);
    expect(auditListB.body.items).toHaveLength(0);
  });

  it('redacts secrets, PII, and custom org patterns BEFORE writing to MongoDB', async () => {
    const admin = await createOrgSession(ctx, 'org-default', 'admin', 'sec@default.test');
    await OrganizationModel.findOneAndUpdate(
      { slug: 'org-default' },
      { $set: { name: 'Default', customRedactionPatterns: ['INTERNAL-SECRET-\\d+'] } },
      { upsert: true, returnDocument: 'after' },
    );

    const alertPayload = JSON.stringify({
      source: 'alertmanager',
      alerts: [
        {
          fingerprint: 'fp-redact-1',
          service: 'checkout',
          signal: 'log',
          severity: 'high',
          category: 'auth_error',
          value: 1,
          summary:
            'Failed with Bearer eyJhbGciOi.secret and key gsk_1234567890abcdefghijklmnop for user alice@example.com phone 555-123-4567 code INTERNAL-SECRET-9988',
          labels: {
            token: 'nvapi-abcdefghijklmnop1234567890',
            owner: 'bob@example.com',
          },
          startsAt: new Date().toISOString(),
        },
      ],
    });
    const nowSec = Math.floor(Date.now() / 1000);
    const sig = computeWebhookSignatureHeader(ctx.env.WEBHOOK_HMAC_SECRET, alertPayload, nowSec);

    await request(ctx.app)
      .post('/api/v1/ingest/alerts')
      .set('Content-Type', 'application/json')
      .set('X-OpsPilot-Signature', sig)
      .send(alertPayload)
      .expect(202);

    const savedAlert = await AlertModel.findOne({ fingerprint: 'fp-redact-1' });
    expect(savedAlert?.summary).not.toContain('gsk_1234567890abcdefghijklmnop');
    expect(savedAlert?.summary).not.toContain('alice@example.com');
    expect(savedAlert?.summary).not.toContain('555-123-4567');
    expect(savedAlert?.summary).not.toContain('INTERNAL-SECRET-9988');
    expect(savedAlert?.summary).toContain('[REDACTED:');
    const labels = savedAlert?.labels as Record<string, string>;
    expect(labels['token']).not.toContain('nvapi-');
    expect(labels['owner']).not.toContain('bob@example.com');

    // Deploy redaction
    const deployPayload = JSON.stringify({
      service: 'payment',
      commitSha: '1234567abcdef',
      author: 'dev@secret.test',
      diffSummary: 'Added URI mongodb://admin:SuperSecretPass@db.internal/app',
      status: 'succeeded',
      deployedAt: new Date().toISOString(),
    });
    const deploySig = computeWebhookSignatureHeader(ctx.env.WEBHOOK_HMAC_SECRET, deployPayload, nowSec);
    await request(ctx.app)
      .post('/api/v1/ingest/deploys')
      .set('Content-Type', 'application/json')
      .set('X-OpsPilot-Signature', deploySig)
      .send(deployPayload)
      .expect(202);

    const savedDeploy = await DeploymentModel.findOne({ commitSha: '1234567abcdef' });
    expect(savedDeploy?.diffSummary).not.toContain('SuperSecretPass');
    expect(savedDeploy?.author).not.toContain('dev@secret.test');

    // Chat message redaction
    await request(ctx.app)
      .post('/api/v1/chat')
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        message: 'Check token sk-1234567890abcdefghijklmnop and INTERNAL-SECRET-4455',
        timezone: 'UTC',
      })
      .expect(200);

    const savedChat = await ChatMessageModel.findOne({ role: 'user' });
    expect(savedChat?.content).not.toContain('sk-1234567890abcdefghijklmnop');
    expect(savedChat?.content).not.toContain('INTERNAL-SECRET-4455');
  });

  it('maintains tamper-evident SHA-256 hash chain and catches tampered/deleted audit entries', async () => {
    const admin = await createOrgSession(ctx, 'org-audit', 'admin', 'admin@audit.test');

    await recordAudit({
      orgId: 'org-audit',
      actorId: admin.userId,
      actorRole: 'admin',
      eventType: 'audit.test.1',
      resourceType: 'system',
      resourceId: '1',
      outcome: 'succeeded',
    });
    await recordAudit({
      orgId: 'org-audit',
      actorId: admin.userId,
      actorRole: 'admin',
      eventType: 'audit.test.2',
      resourceType: 'system',
      resourceId: '2',
      outcome: 'allowed',
      metadata: { apiKey: 'opsp_shouldBeRedacted123456' },
    });
    await recordAudit({
      orgId: 'org-audit',
      actorId: admin.userId,
      actorRole: 'admin',
      eventType: 'audit.test.3',
      resourceType: 'system',
      resourceId: '3',
      outcome: 'succeeded',
    });

    const okRes = await request(ctx.app)
      .get('/api/v1/audit/verify')
      .set('Cookie', admin.cookie)
      .expect(200);
    expect(okRes.body.valid).toBe(true);
    expect(okRes.body.checkedCount).toBe(3);

    // Ensure metadata secret was redacted before hashing/storing
    const secondDoc = await AuditLogModel.findOne({ orgId: 'org-audit', eventType: 'audit.test.2' });
    expect(JSON.stringify(secondDoc?.metadata)).not.toContain('opsp_shouldBeRedacted123456');

    // Simulate out-of-band DB tampering directly on underlying collection driver
    await AuditLogModel.collection.updateOne(
      { _id: secondDoc!._id },
      { $set: { outcome: 'denied' } },
    );

    const tamperedRes = await request(ctx.app)
      .get('/api/v1/audit/verify')
      .set('Cookie', admin.cookie)
      .expect(409);
    expect(tamperedRes.body.valid).toBe(false);
    expect(tamperedRes.body.brokenAtIndex).toBe(1);

    // Also detect deleted middle record on a clean chain
    await AuditLogModel.collection.deleteMany({ orgId: 'org-del' });
    await recordAudit({ orgId: 'org-del', actorId: 'a', actorRole: 'admin', eventType: 'e1', resourceType: 'r', resourceId: '1', outcome: 'succeeded' });
    await recordAudit({ orgId: 'org-del', actorId: 'a', actorRole: 'admin', eventType: 'e2', resourceType: 'r', resourceId: '2', outcome: 'succeeded' });
    await recordAudit({ orgId: 'org-del', actorId: 'a', actorRole: 'admin', eventType: 'e3', resourceType: 'r', resourceId: '3', outcome: 'succeeded' });
    const mid = await AuditLogModel.findOne({ orgId: 'org-del', eventType: 'e2' });
    await AuditLogModel.collection.deleteOne({ _id: mid!._id });

    const missingCheck = await verifyAuditChain('org-del');
    expect(missingCheck.valid).toBe(false);
    expect(missingCheck.brokenAtIndex).toBe(1);
  });

  it('supports single-use 48h organization invitations and sanitizes Markdown export', async () => {
    const admin = await createOrgSession(ctx, 'org-inv', 'admin', 'admin@inv.test');
    const invitee = await createOrgSession(ctx, 'org-default', 'viewer', 'new@inv.test');

    const created = await request(ctx.app)
      .post('/api/v1/orgs/invitations')
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ email: 'new@inv.test', role: 'approver' })
      .expect(201);

    const token = created.body.token as string;
    expect(token.startsWith('inv_')).toBe(true);

    // First accept succeeds
    const accepted = await request(ctx.app)
      .post('/api/v1/orgs/invitations/accept')
      .set('Cookie', invitee.cookie)
      .set('X-CSRF-Token', invitee.csrfToken)
      .send({ token })
      .expect(200);
    expect(accepted.body.orgId).toBe('org-inv');
    expect(accepted.body.role).toBe('approver');

    // Second accept (replay) fails
    await request(ctx.app)
      .post('/api/v1/orgs/invitations/accept')
      .set('Cookie', invitee.cookie)
      .set('X-CSRF-Token', invitee.csrfToken)
      .send({ token })
      .expect(401);

    // Markdown export sanitizes raw script tags & javascript: links
    const pm = await PostmortemModel.create({
      orgId: 'org-inv',
      incidentId: 'inc-xss',
      title: 'Outage <script>alert(1)</script>',
      summary: 'See [click](javascript:alert(1)) and <img src=x onerror=alert(1)>',
      impact: 'Minor',
      rootCause: 'Bug',
    });

    const exported = await request(ctx.app)
      .get(`/api/v1/postmortems/${pm._id.toString()}/export`)
      .set('Cookie', admin.cookie)
      .expect(200);
    expect(exported.text).not.toContain('<script>');
    expect(exported.text).not.toContain('javascript:alert(1)');
    expect(exported.text).toContain('&lt;script&gt;');
  });
});
