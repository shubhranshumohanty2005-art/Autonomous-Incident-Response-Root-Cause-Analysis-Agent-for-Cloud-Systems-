import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApiErrorSchema } from '@opspilot/shared';
import { safeEqualHexOrString } from '../src/lib/crypto.js';
import { createTestContext, type TestContext } from './helpers/testContext.js';

describe('Authentication, Email OTP 2FA, and Trusted Device', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  beforeEach(async () => {
    await ctx.resetDb();
    ctx.redis.nowMs = () => Date.now();
    await ctx.redis.quit();
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('assigns admin role for ADMIN_EMAILS and viewer role for others', async () => {
    ctx.firebase.tokens.set('valid-admin-token-1234567890', {
      uid: 'uid-admin',
      email: 'admin@opspilot.test',
      emailVerified: true,
      name: 'Ops Admin',
      photo: null,
    });
    ctx.firebase.tokens.set('valid-viewer-token-1234567890', {
      uid: 'uid-viewer',
      email: 'alice@opspilot.test',
      emailVerified: true,
      name: 'Alice Viewer',
      photo: null,
    });

    const adminInit = await request(ctx.app)
      .post('/api/v1/auth/session')
      .send({ idToken: 'valid-admin-token-1234567890' })
      .expect(200);
    expect(adminInit.body.status).toBe('otp_required');
    expect(adminInit.body.emailMasked).toBe('a***@opspilot.test');

    // Ensure raw OTP is NEVER stored in Redis — only HMAC-SHA256 digest
    const adminOtp = ctx.mailer.sent[0]!.code;
    expect(adminOtp).toMatch(/^\d{6}$/);
    for (const key of ctx.redis.snapshotKeys()) {
      const val = ctx.redis.rawGet(key) ?? '';
      expect(val).not.toContain(`"${adminOtp}"`);
      expect(val).not.toContain(`:${adminOtp}`);
    }

    const adminVerify = await request(ctx.app)
      .post('/api/v1/auth/otp/verify')
      .send({ challengeId: adminInit.body.challengeId, code: adminOtp, trustDevice: false })
      .expect(200);
    expect(adminVerify.body.user.role).toBe('admin');

    const cookies = adminVerify.headers['set-cookie'] as string[];
    const sessionCookie = cookies.find((c) => c.startsWith(`${ctx.env.COOKIE_NAME}=`))!;
    expect(sessionCookie).toContain('HttpOnly');
    expect(sessionCookie).toContain('SameSite=Strict');
    expect(sessionCookie).toContain('Secure');

    // Viewer check
    const viewerInit = await request(ctx.app)
      .post('/api/v1/auth/session')
      .send({ idToken: 'valid-viewer-token-1234567890' })
      .expect(200);
    const viewerVerify = await request(ctx.app)
      .post('/api/v1/auth/otp/verify')
      .send({ challengeId: viewerInit.body.challengeId, code: ctx.mailer.sent[1]!.code })
      .expect(200);
    expect(viewerVerify.body.user.role).toBe('viewer');
  });

  it('returns generic error on invalid Firebase token matching ApiErrorSchema', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/auth/session')
      .send({ idToken: 'definitely-invalid-token-1234567890' })
      .expect(401);
    const parsed = ApiErrorSchema.parse(res.body);
    expect(parsed.error.code).toBe('AUTH_FAILED');
    expect(parsed.error.message).toBe('Authentication failed');
  });

  it('rejects expired OTP with generic error', async () => {
    ctx.firebase.tokens.set('tok-expiry-1234567890', {
      uid: 'uid-expiry',
      email: 'expiry@opspilot.test',
      emailVerified: true,
      name: 'Expiry User',
      photo: null,
    });

    const init = await request(ctx.app)
      .post('/api/v1/auth/session')
      .send({ idToken: 'tok-expiry-1234567890' })
      .expect(200);
    const code = ctx.mailer.sent[0]!.code;

    // Advance clock past 5-minute TTL
    ctx.redis.advanceMs(301_000);

    const res = await request(ctx.app)
      .post('/api/v1/auth/otp/verify')
      .send({ challengeId: init.body.challengeId, code })
      .expect(401);
    expect(res.body.error.message).toBe('Invalid or expired verification code');
  });

  it('enforces single-use OTP replay rejection', async () => {
    ctx.firebase.tokens.set('tok-replay-1234567890', {
      uid: 'uid-replay',
      email: 'replay@opspilot.test',
      emailVerified: true,
      name: 'Replay User',
      photo: null,
    });

    const init = await request(ctx.app)
      .post('/api/v1/auth/session')
      .send({ idToken: 'tok-replay-1234567890' })
      .expect(200);
    const code = ctx.mailer.sent[0]!.code;

    await request(ctx.app)
      .post('/api/v1/auth/otp/verify')
      .send({ challengeId: init.body.challengeId, code })
      .expect(200);

    const replay = await request(ctx.app)
      .post('/api/v1/auth/otp/verify')
      .send({ challengeId: init.body.challengeId, code })
      .expect(401);
    expect(replay.body.error.message).toBe('Invalid or expired verification code');
  });

  it('locks out user for 15 minutes after 5 wrong OTP attempts', async () => {
    ctx.firebase.tokens.set('tok-lock-01234567890123', {
      uid: 'uid-lock',
      email: 'lock@opspilot.test',
      emailVerified: true,
      name: 'Lock User',
      photo: null,
    });

    const init = await request(ctx.app)
      .post('/api/v1/auth/session')
      .send({ idToken: 'tok-lock-01234567890123' })
      .expect(200);
    const correctCode = ctx.mailer.sent[0]!.code;
    const wrongCode = correctCode === '000000' ? '999999' : '000000';

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const res = await request(ctx.app)
        .post('/api/v1/auth/otp/verify')
        .send({ challengeId: init.body.challengeId, code: wrongCode })
        .expect(401);
      expect(res.body.error.message).toBe('Invalid or expired verification code');
    }

    const fifth = await request(ctx.app)
      .post('/api/v1/auth/otp/verify')
      .send({ challengeId: init.body.challengeId, code: wrongCode })
      .expect(429);
    expect(fifth.body.error.code).toBe('OTP_LOCKED');

    // New session initiation must also be blocked while locked out
    const blocked = await request(ctx.app)
      .post('/api/v1/auth/session')
      .send({ idToken: 'tok-lock-01234567890123' })
      .expect(429);
    expect(blocked.body.error.code).toBe('OTP_LOCKED');

    // After 15m lockout expires, user can request a fresh OTP
    ctx.redis.advanceMs(901_000);
    await request(ctx.app)
      .post('/api/v1/auth/session')
      .send({ idToken: 'tok-lock-01234567890123' })
      .expect(200);
  });

  it('enforces 60s resend cooldown and 5 sends/hour limit', async () => {
    ctx.firebase.tokens.set('tok-resend-1234567890', {
      uid: 'uid-resend',
      email: 'resend@opspilot.test',
      emailVerified: true,
      name: 'Resend User',
      photo: null,
    });

    const init = await request(ctx.app)
      .post('/api/v1/auth/session')
      .send({ idToken: 'tok-resend-1234567890' })
      .expect(200);

    // Immediate resend hits 60s cooldown
    const tooSoon = await request(ctx.app)
      .post('/api/v1/auth/otp/resend')
      .send({ challengeId: init.body.challengeId })
      .expect(429);
    expect(tooSoon.body.error.code).toBe('OTP_COOLDOWN');

    // Advance 61s each resend for 4 more sends (total 5 sends/hr allowed)
    for (let i = 0; i < 4; i += 1) {
      ctx.redis.advanceMs(61_000);
      await request(ctx.app)
        .post('/api/v1/auth/otp/resend')
        .send({ challengeId: init.body.challengeId })
        .expect(200);
    }

    // 6th send within the hour is blocked
    ctx.redis.advanceMs(61_000);
    const overLimit = await request(ctx.app)
      .post('/api/v1/auth/otp/resend')
      .send({ challengeId: init.body.challengeId })
      .expect(429);
    expect(overLimit.body.error.code).toBe('OTP_SEND_LIMIT');
  });

  it('supports revocable 7-day trusted-device cookie and logout revocation', async () => {
    ctx.firebase.tokens.set('tok-trusted-01234567890', {
      uid: 'uid-td',
      email: 'trusted@opspilot.test',
      emailVerified: true,
      name: 'Trusted User',
      photo: null,
    });

    const init = await request(ctx.app)
      .post('/api/v1/auth/session')
      .send({ idToken: 'tok-trusted-01234567890' })
      .expect(200);

    const verify = await request(ctx.app)
      .post('/api/v1/auth/otp/verify')
      .send({
        challengeId: init.body.challengeId,
        code: ctx.mailer.sent[0]!.code,
        trustDevice: true,
      })
      .expect(200);

    expect(verify.body.trustedDeviceExpiresAt).toBeTruthy();
    const setCookies = verify.headers['set-cookie'] as string[];
    const tdCookie = setCookies.find((c) => c.startsWith(`${ctx.env.TRUSTED_DEVICE_COOKIE_NAME}=`))!;
    const tdPair = tdCookie.split(';')[0]!;

    // Next sign-in with trusted device bypasses OTP
    const bypass = await request(ctx.app)
      .post('/api/v1/auth/session')
      .set('Cookie', tdPair)
      .send({ idToken: 'tok-trusted-01234567890' })
      .expect(200);
    expect(bypass.body.status).toBe('authenticated');

    const bypassCookies = bypass.headers['set-cookie'] as string[];
    const sessionPair = bypassCookies
      .find((c) => c.startsWith(`${ctx.env.COOKIE_NAME}=`))!
      .split(';')[0]!;
    const csrfToken = bypass.body.csrfToken as string;

    // /auth/me confirms trustedDevice
    const me = await request(ctx.app)
      .get('/api/v1/auth/me')
      .set('Cookie', sessionPair)
      .expect(200);
    expect(me.body.trustedDevice).toBe(true);

    // Logout revokes both session and trusted device cookie
    await request(ctx.app)
      .post('/api/v1/auth/logout')
      .set('Cookie', `${sessionPair}; ${tdPair}`)
      .set('X-CSRF-Token', csrfToken)
      .send({ revokeTrustedDevice: true })
      .expect(200);

    await request(ctx.app).get('/api/v1/auth/me').set('Cookie', sessionPair).expect(401);

    const afterRevoke = await request(ctx.app)
      .post('/api/v1/auth/session')
      .set('Cookie', tdPair)
      .send({ idToken: 'tok-trusted-01234567890' })
      .expect(200);
    expect(afterRevoke.body.status).toBe('otp_required');
  });

  it('compares secrets with constant-time equality helper', () => {
    expect(safeEqualHexOrString('abcdef123456', 'abcdef123456')).toBe(true);
    expect(safeEqualHexOrString('abcdef123456', 'abcdef123457')).toBe(false);
    expect(safeEqualHexOrString('short', 'much-longer-string')).toBe(false);
  });
});
