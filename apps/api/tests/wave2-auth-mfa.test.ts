import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { computeTotpCode, computeTotpCodeForStep, getTotpStep } from '../src/lib/totp.js';
import { UserModel } from '../src/modules/users/model.js';
import { createTestContext, type TestContext } from './helpers/testContext.js';

describe('Wave 2: RFC 6238 TOTP, AES-256-GCM encryption, recovery codes, and refresh-token rotation', () => {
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

  it('sets up TOTP encrypted at rest, validates drift window, blocks replays, and consumes recovery codes once', async () => {
    const admin = await ctx.createAuthSession('admin', 'mfa@opspilot.test');

    // 1. Setup returns otpauth:// URI, Base32 key, and 10 recovery codes
    const setup = await request(ctx.app)
      .post('/api/v1/auth/totp/setup')
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrfToken)
      .expect(200);

    const secret = setup.body.manualEntryKey as string;
    const recoveryCodes = setup.body.recoveryCodes as string[];
    expect(setup.body.otpauthUri).toContain('otpauth://totp/');
    expect(recoveryCodes).toHaveLength(10);

    // Ensure plaintext TOTP secret & recovery codes are NEVER stored in MongoDB
    const pendingUser = await UserModel.findById(admin.userId);
    expect(pendingUser?.totpPendingSecretEncrypted?.startsWith('v1:')).toBe(true);
    expect(pendingUser?.totpPendingSecretEncrypted).not.toContain(secret);
    expect(pendingUser?.totpPendingRecoveryCodeHashes).toHaveLength(10);
    expect(pendingUser?.totpPendingRecoveryCodeHashes).not.toContain(recoveryCodes[0]);

    // 2. Confirm enables TOTP
    const confirmCode = computeTotpCode(secret);
    const confirmed = await request(ctx.app)
      .post('/api/v1/auth/totp/confirm')
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ code: confirmCode })
      .expect(200);
    expect(confirmed.body.totpEnabled).toBe(true);

    // 3. Replaying the EXACT same step code MUST be rejected
    const replay = await request(ctx.app)
      .post('/api/v1/auth/totp/verify')
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ code: confirmCode })
      .expect(401);
    expect(replay.body.error.code).toBe('TOTP_REPLAYED');

    // 4. +1 time-step drift window code succeeds
    const nextStepCode = computeTotpCodeForStep(secret, getTotpStep() + 1);
    await request(ctx.app)
      .post('/api/v1/auth/totp/verify')
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ code: nextStepCode })
      .expect(200);

    // 5. Previous step now strictly blocked (<= lastUsedStep)
    const olderCode = computeTotpCodeForStep(secret, getTotpStep());
    await request(ctx.app)
      .post('/api/v1/auth/totp/verify')
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ code: olderCode })
      .expect(401);

    // 6. Single-use recovery code works once then fails on reuse
    const recOk = await request(ctx.app)
      .post('/api/v1/auth/totp/recovery')
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ recoveryCode: recoveryCodes[0] })
      .expect(200);
    expect(recOk.body.verified).toBe(true);
    expect(recOk.body.remainingRecoveryCodes).toBe(9);

    await request(ctx.app)
      .post('/api/v1/auth/totp/recovery')
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ recoveryCode: recoveryCodes[0] })
      .expect(401);
  });

  it('rotates refresh tokens and revokes the ENTIRE family on reuse attack', async () => {
    ctx.firebase.tokens.set('tok-refresh-user-123456', {
      uid: 'uid-rft',
      email: 'rft@opspilot.test',
      emailVerified: true,
      name: 'Refresh User',
      photo: null,
    });

    const init = await request(ctx.app)
      .post('/api/v1/auth/session')
      .send({ idToken: 'tok-refresh-user-123456' })
      .expect(200);

    const verify = await request(ctx.app)
      .post('/api/v1/auth/otp/verify')
      .send({ challengeId: init.body.challengeId, code: ctx.mailer.sent[0]!.code })
      .expect(200);

    const setCookies1 = verify.headers['set-cookie'] as string[];
    const rft1Pair = setCookies1.find((c) => c.startsWith(`${ctx.env.REFRESH_COOKIE_NAME}=`))!.split(';')[0]!;

    // Legitimate rotation: rft1 -> rft2
    const rot1 = await request(ctx.app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', rft1Pair)
      .expect(200);
    const setCookies2 = rot1.headers['set-cookie'] as string[];
    const rft2Pair = setCookies2.find((c) => c.startsWith(`${ctx.env.REFRESH_COOKIE_NAME}=`))!.split(';')[0]!;
    const session2Pair = setCookies2.find((c) => c.startsWith(`${ctx.env.COOKIE_NAME}=`))!.split(';')[0]!;

    // Active rotated session works
    await request(ctx.app).get('/api/v1/auth/me').set('Cookie', session2Pair).expect(200);

    // ATTACK: Attacker replays already-rotated rft1 -> triggers family revocation!
    const reuseRes = await request(ctx.app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', rft1Pair)
      .expect(401);
    expect(reuseRes.body.error.code).toBe('REFRESH_TOKEN_REUSED');

    // Legitimate holder's rft2 AND active session2 are BOTH revoked immediately!
    await request(ctx.app).post('/api/v1/auth/refresh').set('Cookie', rft2Pair).expect(401);
    await request(ctx.app).get('/api/v1/auth/me').set('Cookie', session2Pair).expect(401);
  });
});
