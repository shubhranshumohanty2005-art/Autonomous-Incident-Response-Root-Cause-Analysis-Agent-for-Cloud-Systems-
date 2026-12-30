import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { computeTotpCode } from '../src/lib/totp.js';
import { AuditLogModel } from '../src/modules/audit/model.js';
import { verifyAuditChain } from '../src/modules/audit/service.js';
import { UserModel } from '../src/modules/users/model.js';
import { createTestContext, type TestContext } from './helpers/testContext.js';

describe('TOTP setup cancellation and secret rotation', () => {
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

  it('clears pending secret on cancel, rejects confirm with 409, and keeps audit chain intact', async () => {
    const user = await ctx.createAuthSession('admin', 'cancel-totp@opspilot.test');

    const setup = await request(ctx.app)
      .post('/api/v1/auth/totp/setup')
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .expect(200);

    const oldSecret = setup.body.manualEntryKey as string;
    const beforeCancel = await UserModel.findById(user.userId);
    expect(beforeCancel?.totpPendingSecretEncrypted).toBeTruthy();

    const cancelRes = await request(ctx.app)
      .post('/api/v1/auth/totp/cancel')
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .expect(200);

    expect(cancelRes.body).toEqual({ cancelled: true, invalidatedPending: true });

    const afterCancel = await UserModel.findById(user.userId);
    expect(afterCancel?.totpPendingSecretEncrypted).toBeNull();
    expect(afterCancel?.totpPendingRecoveryCodeHashes).toEqual([]);
    expect(afterCancel?.totpEnabled).toBe(false);

    // Attempting to confirm using the cancelled secret MUST fail with 409 TOTP_SETUP_MISSING
    const confirmAfterCancel = await request(ctx.app)
      .post('/api/v1/auth/totp/confirm')
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .send({ code: computeTotpCode(oldSecret) })
      .expect(409);

    expect(confirmAfterCancel.body.error.code).toBe('TOTP_SETUP_MISSING');

    // Audit log records cancellation and hash chain remains valid
    const cancelAudit = await AuditLogModel.findOne({
      orgId: user.orgId,
      eventType: 'auth.totp.setup_cancelled',
    });
    expect(cancelAudit).not.toBeNull();
    expect(cancelAudit?.resourceId).toBe(user.userId);
    expect(JSON.stringify(cancelAudit?.metadata ?? {})).not.toContain(oldSecret);

    const chain = await verifyAuditChain(user.orgId);
    expect(chain.valid).toBe(true);
  });

  it('setup -> cancel -> setup issues a distinct secret where the old secret code is rejected', async () => {
    const user = await ctx.createAuthSession('admin', 'rotate-totp@opspilot.test');

    const first = await request(ctx.app)
      .post('/api/v1/auth/totp/setup')
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .expect(200);
    const oldSecret = first.body.manualEntryKey as string;

    await request(ctx.app)
      .post('/api/v1/auth/totp/cancel')
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .expect(200);

    const second = await request(ctx.app)
      .post('/api/v1/auth/totp/setup')
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .expect(200);
    const newSecret = second.body.manualEntryKey as string;

    expect(newSecret).not.toBe(oldSecret);
    expect(second.body.otpauthUri).not.toBe(first.body.otpauthUri);

    // Code generated from the invalidated old secret MUST fail
    const oldCode = computeTotpCode(oldSecret);
    const newCode = computeTotpCode(newSecret);
    expect(oldCode).not.toBe(newCode);

    const failOld = await request(ctx.app)
      .post('/api/v1/auth/totp/confirm')
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .send({ code: oldCode })
      .expect(401);
    expect(failOld.body.error.code).toBe('INVALID_TOTP');

    // Code generated from the new secret succeeds
    const okNew = await request(ctx.app)
      .post('/api/v1/auth/totp/confirm')
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .send({ code: newCode })
      .expect(200);
    expect(okNew.body.totpEnabled).toBe(true);
  });

  it('calling cancel when no setup is pending is idempotent and returns invalidatedPending: false', async () => {
    const user = await ctx.createAuthSession('admin', 'noop-cancel@opspilot.test');

    const res = await request(ctx.app)
      .post('/api/v1/auth/totp/cancel')
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .expect(200);

    expect(res.body).toEqual({ cancelled: true, invalidatedPending: false });
  });
});
