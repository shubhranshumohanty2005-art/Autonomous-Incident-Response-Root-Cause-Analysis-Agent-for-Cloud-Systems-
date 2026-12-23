import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApiErrorSchema } from '@opspilot/shared';
import { stripMongoOperators } from '../src/middleware/security.js';
import { createTestContext, type TestContext } from './helpers/testContext.js';

describe('Security middleware (CSRF, NoSQL sanitization, RBAC, correlation ID, error envelope)', () => {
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

  it('enforces CSRF token on state-changing authenticated cookie routes', async () => {
    const admin = await ctx.createAuthSession('admin');

    // Missing CSRF header -> 403
    const missing = await request(ctx.app)
      .post('/api/v1/actions/kill-switch')
      .set('Cookie', admin.cookie)
      .send({ enabled: true, reason: 'Testing missing CSRF' })
      .expect(403);
    expect(ApiErrorSchema.parse(missing.body).error.code).toBe('CSRF_TOKEN_MISSING');

    // Wrong CSRF header -> 403
    const invalid = await request(ctx.app)
      .post('/api/v1/actions/kill-switch')
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', 'wrong-csrf-token-value')
      .send({ enabled: true, reason: 'Testing invalid CSRF' })
      .expect(403);
    expect(ApiErrorSchema.parse(invalid.body).error.code).toBe('CSRF_TOKEN_INVALID');

    // Matching CSRF header -> 200
    await request(ctx.app)
      .post('/api/v1/actions/kill-switch')
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ enabled: true, reason: 'Testing valid CSRF' })
      .expect(200);
  });

  it('strips MongoDB $ operators, dot-notation keys, and prototype pollution keys', () => {
    const input = {
      name: 'checkout',
      $where: 'malicious()',
      'nested.field': 'injected',
      nested: {
        $ne: null,
        safe: 42,
        arr: [{ $gt: 1, ok: true }],
      },
      __proto__: { polluted: true },
    };
    const cleaned = stripMongoOperators(input);
    expect(cleaned.strippedCount).toBeGreaterThanOrEqual(4);
    expect(cleaned.value).toEqual({
      name: 'checkout',
      nested: {
        safe: 42,
        arr: [{ ok: true }],
      },
    });
  });

  it('neutralizes NoSQL injection query operators on Express 5 routes', async () => {
    const viewer = await ctx.createAuthSession('viewer');
    const res = await request(ctx.app)
      .get('/api/v1/incidents?severity[$ne]=info&title.dot=bad')
      .set('Cookie', viewer.cookie)
      .expect(200);
    expect(res.body.items).toEqual([]);
  });

  it('propagates or generates X-Request-Id and emits ApiErrorSchema on 404/400', async () => {
    const viewer = await ctx.createAuthSession('viewer');
    const customId = 'req-trace-12345';
    const notFound = await request(ctx.app)
      .get('/api/v1/does-not-exist')
      .set('Cookie', viewer.cookie)
      .set('X-Request-Id', customId)
      .expect(404);
    expect(notFound.headers['x-request-id']).toBe(customId);
    const parsed = ApiErrorSchema.parse(notFound.body);
    expect(parsed.error.requestId).toBe(customId);
    expect(parsed.error.code).toBe('ROUTE_NOT_FOUND');

    // Unauthenticated unknown route under /api/v1 fails closed with 401
    await request(ctx.app).get('/api/v1/does-not-exist').expect(401);

    const badJson = await request(ctx.app)
      .post('/api/v1/auth/session')
      .set('Content-Type', 'application/json')
      .send('{broken json')
      .expect(400);
    expect(ApiErrorSchema.parse(badJson.body).error.code).toBe('INVALID_JSON');
  });

  it('enforces RBAC on admin-only routes', async () => {
    const viewer = await ctx.createAuthSession('viewer');
    const operator = await ctx.createAuthSession('operator');
    const admin = await ctx.createAuthSession('admin');

    await request(ctx.app).get('/api/v1/users').set('Cookie', viewer.cookie).expect(403);
    await request(ctx.app).get('/api/v1/users').set('Cookie', operator.cookie).expect(403);
    await request(ctx.app).get('/api/v1/users').set('Cookie', admin.cookie).expect(200);

    await request(ctx.app).get('/api/v1/audit').set('Cookie', operator.cookie).expect(403);
    await request(ctx.app).get('/api/v1/audit').set('Cookie', admin.cookie).expect(200);

    await request(ctx.app).get('/api/v1/api-keys').set('Cookie', viewer.cookie).expect(403);
    await request(ctx.app).get('/api/v1/api-keys').set('Cookie', admin.cookie).expect(200);
  });

  it('rejects disallowed CORS origins', async () => {
    const res = await request(ctx.app)
      .get('/health/live')
      .set('Origin', 'https://evil.example.org')
      .expect(403);
    expect(ApiErrorSchema.parse(res.body).error.code).toBe('CORS_FORBIDDEN');
  });
});
