import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { computeTotpCode, computeTotpCodeForStep, getTotpStep } from '../src/lib/totp.js';
import { verifyAuditChain } from '../src/modules/audit/service.js';
import { createTestContext, type TestContext } from './helpers/testContext.js';

describe('TOTP required on login when authenticator is enabled', () => {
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

  async function enrollUserWithTotp(email: string, idToken: string) {
    ctx.firebase.tokens.set(idToken, {
      uid: `uid-${email}`,
      email,
      emailVerified: true,
      name: 'TOTP Login User',
      photo: null,
    });

    // Initial login via Email OTP
    const init = await request(ctx.app)
      .post('/api/v1/auth/session')
      .send({ idToken })
      .expect(200);
    expect(init.body.status).toBe('otp_required');

    const otpCode = ctx.mailer.sent[0]!.code;
    const verified = await request(ctx.app)
      .post('/api/v1/auth/otp/verify')
      .send({ challengeId: init.body.challengeId, code: otpCode, trustDevice: true })
      .expect(200);

    const setCookies = verified.headers['set-cookie'] as string[];
    const sessionPair = setCookies.find((c) => c.startsWith(`${ctx.env.COOKIE_NAME}=`))!.split(';')[0]!;
    const trustedPair = setCookies.find((c) => c.startsWith(`${ctx.env.TRUSTED_DEVICE_COOKIE_NAME}=`))!.split(';')[0]!;
    const csrfToken = verified.body.csrfToken as string;

    // Enroll and confirm TOTP
    const setup = await request(ctx.app)
      .post('/api/v1/auth/totp/setup')
      .set('Cookie', `${sessionPair}; ${ctx.env.CSRF_COOKIE_NAME}=${csrfToken}`)
      .set('X-CSRF-Token', csrfToken)
      .expect(200);

    const secret = setup.body.manualEntryKey as string;
    const recoveryCodes = setup.body.recoveryCodes as string[];

    await request(ctx.app)
      .post('/api/v1/auth/totp/confirm')
      .set('Cookie', `${sessionPair}; ${ctx.env.CSRF_COOKIE_NAME}=${csrfToken}`)
      .set('X-CSRF-Token', csrfToken)
      .send({ code: computeTotpCode(secret) })
      .expect(200);

    ctx.mailer.sent.length = 0;
    return { secret, recoveryCodes, trustedPair, orgId: verified.body.user.orgId as string };
  }

  it('requires TOTP before issuing session (even with a trusted-device cookie), skips email OTP, blocks challenge reuse and step replay', async () => {
    const idToken = 'tok-totp-login-1234567890';
    const { secret, trustedPair, orgId } = await enrollUserWithTotp('totp-login@opspilot.test', idToken);

    // Subsequent login MUST return totp_required, NOT authenticated, and NOT send an email OTP
    const login = await request(ctx.app)
      .post('/api/v1/auth/session')
      .set('Cookie', trustedPair)
      .send({ idToken })
      .expect(200);

    expect(login.body.status).toBe('totp_required');
    expect(login.body.challengeId).toBeTruthy();
    expect(login.body.resendAfterSeconds).toBe(0);
    expect(login.headers['set-cookie']).toBeUndefined();
    expect(ctx.mailer.sent).toHaveLength(0);

    const challengeId = login.body.challengeId as string;

    // Use +1 step (confirm already consumed current step)
    const nextStepCode = computeTotpCodeForStep(secret, getTotpStep() + 1);
    const verifyRes = await request(ctx.app)
      .post('/api/v1/auth/totp/login/verify')
      .send({ challengeId, code: nextStepCode })
      .expect(200);

    expect(verifyRes.body.status).toBe('authenticated');
    expect(verifyRes.body.user.totpEnabled).toBe(true);
    expect(verifyRes.body.trustedDeviceExpiresAt).toBeNull();

    const newCookies = verifyRes.headers['set-cookie'] as string[];
    const newSessionPair = newCookies.find((c) => c.startsWith(`${ctx.env.COOKIE_NAME}=`))!.split(';')[0]!;

    // Session works on /auth/me
    await request(ctx.app).get('/api/v1/auth/me').set('Cookie', newSessionPair).expect(200);

    // Reusing the same login challenge MUST fail
    await request(ctx.app)
      .post('/api/v1/auth/totp/login/verify')
      .send({ challengeId, code: nextStepCode })
      .expect(401);

    // Replaying the same TOTP step on a NEW login challenge MUST fail with TOTP_REPLAYED
    const login2 = await request(ctx.app)
      .post('/api/v1/auth/session')
      .send({ idToken })
      .expect(200);
    expect(login2.body.status).toBe('totp_required');

    const replay = await request(ctx.app)
      .post('/api/v1/auth/totp/login/verify')
      .send({ challengeId: login2.body.challengeId, code: nextStepCode })
      .expect(401);
    expect(replay.body.error.code).toBe('TOTP_REPLAYED');

    const chain = await verifyAuditChain(orgId);
    expect(chain.valid).toBe(true);
  });

  it('locks out account after 5 invalid TOTP login attempts', async () => {
    const idToken = 'tok-totp-lock-1234567890';
    const { secret } = await enrollUserWithTotp('totp-lock@opspilot.test', idToken);

    const login = await request(ctx.app)
      .post('/api/v1/auth/session')
      .send({ idToken })
      .expect(200);
    const challengeId = login.body.challengeId as string;

    const wrongCode = computeTotpCodeForStep(secret, getTotpStep() + 1) === '000000' ? '111111' : '000000';
    for (let i = 1; i <= 4; i++) {
      await request(ctx.app)
        .post('/api/v1/auth/totp/login/verify')
        .send({ challengeId, code: wrongCode })
        .expect(401);
    }

    const locked = await request(ctx.app)
      .post('/api/v1/auth/totp/login/verify')
      .send({ challengeId, code: wrongCode })
      .expect(429);
    expect(locked.body.error.code).toBe('OTP_LOCKED');

    // Trying to start a new login while locked is also rejected with 429
    await request(ctx.app)
      .post('/api/v1/auth/session')
      .send({ idToken })
      .expect(429);
  });

  it('accepts a single-use recovery code during TOTP login and rejects reuse', async () => {
    const idToken = 'tok-totp-recovery-1234567890';
    const { recoveryCodes } = await enrollUserWithTotp('totp-rec@opspilot.test', idToken);

    const login1 = await request(ctx.app)
      .post('/api/v1/auth/session')
      .send({ idToken })
      .expect(200);

    const recOk = await request(ctx.app)
      .post('/api/v1/auth/totp/login/verify')
      .send({ challengeId: login1.body.challengeId, recoveryCode: recoveryCodes[0] })
      .expect(200);
    expect(recOk.body.status).toBe('authenticated');

    // Reuse of the exact same recovery code on a new login MUST fail
    const login2 = await request(ctx.app)
      .post('/api/v1/auth/session')
      .send({ idToken })
      .expect(200);

    const recFail = await request(ctx.app)
      .post('/api/v1/auth/totp/login/verify')
      .send({ challengeId: login2.body.challengeId, recoveryCode: recoveryCodes[0] })
      .expect(401);
    expect(recFail.body.error.code).toBe('INVALID_RECOVERY_CODE');
  });
});
