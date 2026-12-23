import type { User } from '@opspilot/shared';
import type { Logger } from 'pino';
import type { AppEnv } from '../../config/env.js';
import {
  generateOpaqueToken,
  generateOtpCode,
  hashWithPepper,
  hmacSha256Hex,
  maskEmail,
  safeEqualHexOrString,
} from '../../lib/crypto.js';
import { Errors } from '../../lib/errors.js';
import type { RedisLike } from '../../lib/redis.js';
import type { StoredSession } from '../../middleware/auth.js';
import { recordAudit } from '../audit/service.js';
import { toUserDto, UserModel } from '../users/model.js';
import type { FirebaseTokenVerifier } from './firebase.js';
import type { OtpMailer } from './mailer.js';

interface StoredOtpChallenge {
  userId: string;
  email: string;
  digest: string;
  attempts: number;
  createdAt: string;
}

interface StoredTrustedDevice {
  userId: string;
  createdAt: string;
  expiresAt: string;
}

export interface SessionInitResult {
  status: 'otp_required' | 'authenticated';
  challengeId?: string;
  emailMasked: string;
  resendAfterSeconds: number;
  user?: User;
  sessionToken?: string;
  csrfToken?: string;
}

export interface VerifyOtpResult {
  status: 'authenticated';
  user: User;
  sessionToken: string;
  csrfToken: string;
  trustedDeviceToken?: string;
  trustedDeviceExpiresAt: string | null;
}

const GENERIC_AUTH_ERROR = 'Authentication failed';
const GENERIC_OTP_ERROR = 'Invalid or expired verification code';

export class AuthService {
  private readonly adminEmails: Set<string>;

  constructor(
    private readonly env: Pick<
      AppEnv,
      | 'ADMIN_EMAILS'
      | 'OTP_HMAC_SECRET'
      | 'SESSION_HMAC_SECRET'
      | 'SESSION_TTL_HOURS'
      | 'TRUSTED_DEVICE_TTL_DAYS'
      | 'OTP_TTL_SECONDS'
      | 'OTP_MAX_ATTEMPTS'
      | 'OTP_LOCK_SECONDS'
      | 'OTP_RESEND_COOLDOWN_SECONDS'
      | 'OTP_MAX_SENDS_PER_HOUR'
    >,
    private readonly redis: RedisLike,
    private readonly firebaseVerifier: FirebaseTokenVerifier,
    private readonly otpMailer: OtpMailer,
    private readonly logger?: Logger,
  ) {
    this.adminEmails = new Set(env.ADMIN_EMAILS.map((e) => e.toLowerCase()));
  }

  private otpDigest(challengeId: string, code: string): string {
    return hmacSha256Hex(this.env.OTP_HMAC_SECRET, `${challengeId}:${code}`);
  }

  private async upsertUser(identity: {
    uid: string;
    email: string;
    name: string;
    photo: string | null;
  }) {
    const email = identity.email.toLowerCase();
    const shouldBeAdmin = this.adminEmails.has(email);

    let user = await UserModel.findOne({ firebaseUid: identity.uid });
    if (!user) {
      user = await UserModel.findOne({ email });
    }

    if (!user) {
      user = await UserModel.create({
        firebaseUid: identity.uid,
        email,
        name: identity.name,
        photo: identity.photo,
        role: shouldBeAdmin ? 'admin' : 'viewer',
        lastLoginAt: null,
      });
    } else {
      user.firebaseUid = identity.uid;
      user.email = email;
      user.name = identity.name;
      if (identity.photo !== null) user.photo = identity.photo;
      if (shouldBeAdmin && user.role !== 'admin') {
        user.role = 'admin';
      }
      await user.save();
    }

    return user;
  }

  private async issueSession(
    userDto: User,
    trustedDevice: boolean,
  ): Promise<{ sessionToken: string; csrfToken: string }> {
    const sessionToken = generateOpaqueToken(32);
    const sessionHash = hashWithPepper(this.env.SESSION_HMAC_SECRET, sessionToken);
    const csrfToken = generateOpaqueToken(24);
    const ttlSeconds = this.env.SESSION_TTL_HOURS * 3600;

    const payload: StoredSession = {
      userId: userDto.id,
      firebaseUid: userDto.firebaseUid,
      email: userDto.email,
      name: userDto.name,
      role: userDto.role,
      csrfToken,
      trustedDevice,
      createdAt: new Date().toISOString(),
    };

    await this.redis.set(`session:${sessionHash}`, JSON.stringify(payload), { ex: ttlSeconds });
    await this.redis.sadd(`user_sessions:${userDto.id}`, sessionHash);
    await this.redis.expire(`user_sessions:${userDto.id}`, ttlSeconds);

    return { sessionToken, csrfToken };
  }

  private async checkTrustedDevice(
    userId: string,
    rawToken: string | undefined,
  ): Promise<boolean> {
    if (!rawToken || rawToken.length < 16) return false;
    const hash = hashWithPepper(this.env.SESSION_HMAC_SECRET, rawToken);
    const raw = await this.redis.get(`td:${hash}`);
    if (!raw) return false;
    try {
      const parsed = JSON.parse(raw) as StoredTrustedDevice;
      return parsed.userId === userId;
    } catch {
      return false;
    }
  }

  private async checkLockout(userId: string): Promise<void> {
    const lockKey = `otp:lock:${userId}`;
    const locked = await this.redis.get(lockKey);
    if (locked) {
      const ttl = await this.redis.ttl(lockKey);
      const retryAfterSeconds = ttl > 0 ? ttl : this.env.OTP_LOCK_SECONDS;
      throw Errors.tooManyRequests(
        'Too many failed verification attempts. Account verification temporarily locked.',
        'OTP_LOCKED',
        { retryAfterSeconds },
      );
    }
  }

  private async enforceSendRateLimit(userId: string): Promise<void> {
    const sendsKey = `otp:sends:${userId}`;
    const count = await this.redis.incr(sendsKey);
    if (count === 1) {
      await this.redis.expire(sendsKey, 3600);
    }
    if (count > this.env.OTP_MAX_SENDS_PER_HOUR) {
      const ttl = await this.redis.ttl(sendsKey);
      throw Errors.tooManyRequests(
        'Maximum OTP send limit reached. Please try again later.',
        'OTP_SEND_LIMIT',
        { retryAfterSeconds: ttl > 0 ? ttl : 3600 },
      );
    }
  }

  public async createSession(
    idToken: string,
    trustedDeviceCookie: string | undefined,
    meta: { ip?: string; requestId?: string },
  ): Promise<SessionInitResult> {
    let identity;
    try {
      identity = await this.firebaseVerifier.verifyIdToken(idToken);
    } catch (err) {
      if (err instanceof Error && 'code' in err && (err as { code?: string }).code === 'FIREBASE_NOT_CONFIGURED') {
        throw err;
      }
      await recordAudit(
        {
          actorId: 'anonymous',
          actorRole: 'system',
          eventType: 'auth.firebase_verify',
          resourceType: 'auth',
          resourceId: 'session',
          outcome: 'denied',
          ip: meta.ip,
          requestId: meta.requestId,
        },
        this.logger,
      );
      throw Errors.unauthorized(GENERIC_AUTH_ERROR, 'AUTH_FAILED');
    }

    const userDoc = await this.upsertUser(identity);
    const userDto = toUserDto(userDoc);

    // Check revocable 7-day trusted-device cookie
    const isTrusted = await this.checkTrustedDevice(userDto.id, trustedDeviceCookie);
    if (isTrusted) {
      userDoc.lastLoginAt = new Date();
      await userDoc.save();
      const updatedDto = toUserDto(userDoc);
      const { sessionToken, csrfToken } = await this.issueSession(updatedDto, true);
      await recordAudit(
        {
          actorId: updatedDto.id,
          actorRole: updatedDto.role,
          eventType: 'auth.login.trusted_device',
          resourceType: 'user',
          resourceId: updatedDto.id,
          outcome: 'succeeded',
          ip: meta.ip,
          requestId: meta.requestId,
        },
        this.logger,
      );
      return {
        status: 'authenticated',
        emailMasked: maskEmail(updatedDto.email),
        resendAfterSeconds: 0,
        user: updatedDto,
        sessionToken,
        csrfToken,
      };
    }

    // Lockout and hourly send limit checks
    await this.checkLockout(userDto.id);
    await this.enforceSendRateLimit(userDto.id);

    const challengeId = generateOpaqueToken(16);
    const code = generateOtpCode();
    const challenge: StoredOtpChallenge = {
      userId: userDto.id,
      email: userDto.email,
      digest: this.otpDigest(challengeId, code),
      attempts: 0,
      createdAt: new Date().toISOString(),
    };

    await this.redis.set(`otp:chal:${challengeId}`, JSON.stringify(challenge), {
      ex: this.env.OTP_TTL_SECONDS,
    });
    await this.redis.set(`otp:cooldown:${challengeId}`, '1', {
      ex: this.env.OTP_RESEND_COOLDOWN_SECONDS,
    });

    await this.otpMailer.sendOtp({
      to: userDto.email,
      code,
      expiresInSeconds: this.env.OTP_TTL_SECONDS,
    });

    await recordAudit(
      {
        actorId: userDto.id,
        actorRole: userDto.role,
        eventType: 'auth.otp.issued',
        resourceType: 'user',
        resourceId: userDto.id,
        outcome: 'succeeded',
        ip: meta.ip,
        requestId: meta.requestId,
      },
      this.logger,
    );

    return {
      status: 'otp_required',
      challengeId,
      emailMasked: maskEmail(userDto.email),
      resendAfterSeconds: this.env.OTP_RESEND_COOLDOWN_SECONDS,
    };
  }

  public async verifyOtp(
    challengeId: string,
    code: string,
    trustDevice: boolean,
    meta: { ip?: string; requestId?: string },
  ): Promise<VerifyOtpResult> {
    const chalKey = `otp:chal:${challengeId}`;
    const raw = await this.redis.get(chalKey);
    if (!raw) {
      throw Errors.unauthorized(GENERIC_OTP_ERROR, 'INVALID_OTP');
    }

    const challenge = JSON.parse(raw) as StoredOtpChallenge;
    await this.checkLockout(challenge.userId);

    const candidateDigest = this.otpDigest(challengeId, code);
    const matches = safeEqualHexOrString(candidateDigest, challenge.digest);

    if (!matches) {
      const nextAttempts = challenge.attempts + 1;
      const failsKey = `otp:fails:${challenge.userId}`;
      const totalFails = await this.redis.incr(failsKey);
      if (totalFails === 1) {
        await this.redis.expire(failsKey, this.env.OTP_LOCK_SECONDS);
      }

      if (nextAttempts >= this.env.OTP_MAX_ATTEMPTS || totalFails >= this.env.OTP_MAX_ATTEMPTS) {
        await this.redis.set(`otp:lock:${challenge.userId}`, '1', {
          ex: this.env.OTP_LOCK_SECONDS,
        });
        await this.redis.del(chalKey, `otp:cooldown:${challengeId}`);
        await recordAudit(
          {
            actorId: challenge.userId,
            actorRole: 'system',
            eventType: 'auth.otp.locked',
            resourceType: 'user',
            resourceId: challenge.userId,
            outcome: 'denied',
            ip: meta.ip,
            requestId: meta.requestId,
            metadata: { attempts: totalFails },
          },
          this.logger,
        );
        throw Errors.tooManyRequests(
          'Too many failed verification attempts. Account verification temporarily locked.',
          'OTP_LOCKED',
          { retryAfterSeconds: this.env.OTP_LOCK_SECONDS },
        );
      }

      const remainingTtl = await this.redis.ttl(chalKey);
      challenge.attempts = nextAttempts;
      await this.redis.set(chalKey, JSON.stringify(challenge), {
        ex: remainingTtl > 0 ? remainingTtl : this.env.OTP_TTL_SECONDS,
      });

      await recordAudit(
        {
          actorId: challenge.userId,
          actorRole: 'system',
          eventType: 'auth.otp.failed',
          resourceType: 'user',
          resourceId: challenge.userId,
          outcome: 'denied',
          ip: meta.ip,
          requestId: meta.requestId,
        },
        this.logger,
      );

      throw Errors.unauthorized(GENERIC_OTP_ERROR, 'INVALID_OTP');
    }

    // Single-use atomic consumption check to defeat concurrent replay attacks
    const deletedCount = await this.redis.del(chalKey);
    if (deletedCount !== 1) {
      throw Errors.unauthorized(GENERIC_OTP_ERROR, 'INVALID_OTP');
    }
    await this.redis.del(`otp:cooldown:${challengeId}`, `otp:fails:${challenge.userId}`);

    const userDoc = await UserModel.findById(challenge.userId);
    if (!userDoc) {
      throw Errors.unauthorized(GENERIC_AUTH_ERROR, 'AUTH_FAILED');
    }
    userDoc.lastLoginAt = new Date();
    await userDoc.save();
    const userDto = toUserDto(userDoc);

    const { sessionToken, csrfToken } = await this.issueSession(userDto, trustDevice);

    let trustedDeviceToken: string | undefined;
    let trustedDeviceExpiresAt: string | null = null;

    if (trustDevice) {
      trustedDeviceToken = generateOpaqueToken(32);
      const tdHash = hashWithPepper(this.env.SESSION_HMAC_SECRET, trustedDeviceToken);
      const tdTtlSeconds = this.env.TRUSTED_DEVICE_TTL_DAYS * 86400;
      const expiresAt = new Date(Date.now() + tdTtlSeconds * 1000).toISOString();
      const tdRecord: StoredTrustedDevice = {
        userId: userDto.id,
        createdAt: new Date().toISOString(),
        expiresAt,
      };
      await this.redis.set(`td:${tdHash}`, JSON.stringify(tdRecord), { ex: tdTtlSeconds });
      await this.redis.sadd(`user_devices:${userDto.id}`, tdHash);
      await this.redis.expire(`user_devices:${userDto.id}`, tdTtlSeconds);
      trustedDeviceExpiresAt = expiresAt;
    }

    await recordAudit(
      {
        actorId: userDto.id,
        actorRole: userDto.role,
        eventType: 'auth.login.succeeded',
        resourceType: 'user',
        resourceId: userDto.id,
        outcome: 'succeeded',
        ip: meta.ip,
        requestId: meta.requestId,
        metadata: { trustedDevice: trustDevice },
      },
      this.logger,
    );

    return {
      status: 'authenticated',
      user: userDto,
      sessionToken,
      csrfToken,
      trustedDeviceToken,
      trustedDeviceExpiresAt,
    };
  }

  public async resendOtp(
    challengeId: string,
    meta: { ip?: string; requestId?: string },
  ): Promise<{ sent: true; resendAfterSeconds: number }> {
    const chalKey = `otp:chal:${challengeId}`;
    const raw = await this.redis.get(chalKey);
    if (!raw) {
      throw Errors.unauthorized(GENERIC_OTP_ERROR, 'INVALID_OTP');
    }

    const challenge = JSON.parse(raw) as StoredOtpChallenge;
    await this.checkLockout(challenge.userId);

    const cooldownKey = `otp:cooldown:${challengeId}`;
    const inCooldown = await this.redis.get(cooldownKey);
    if (inCooldown) {
      const ttl = await this.redis.ttl(cooldownKey);
      throw Errors.tooManyRequests(
        'Please wait before requesting another verification code.',
        'OTP_COOLDOWN',
        { retryAfterSeconds: ttl > 0 ? ttl : this.env.OTP_RESEND_COOLDOWN_SECONDS },
      );
    }

    await this.enforceSendRateLimit(challenge.userId);

    const newCode = generateOtpCode();
    challenge.digest = this.otpDigest(challengeId, newCode);

    await this.redis.set(chalKey, JSON.stringify(challenge), {
      ex: this.env.OTP_TTL_SECONDS,
    });
    await this.redis.set(cooldownKey, '1', {
      ex: this.env.OTP_RESEND_COOLDOWN_SECONDS,
    });

    await this.otpMailer.sendOtp({
      to: challenge.email,
      code: newCode,
      expiresInSeconds: this.env.OTP_TTL_SECONDS,
    });

    await recordAudit(
      {
        actorId: challenge.userId,
        actorRole: 'system',
        eventType: 'auth.otp.resent',
        resourceType: 'user',
        resourceId: challenge.userId,
        outcome: 'succeeded',
        ip: meta.ip,
        requestId: meta.requestId,
      },
      this.logger,
    );

    return {
      sent: true,
      resendAfterSeconds: this.env.OTP_RESEND_COOLDOWN_SECONDS,
    };
  }

  public async logout(params: {
    sessionHash: string;
    userId: string;
    role: User['role'];
    trustedDeviceCookie?: string;
    revokeTrustedDevice?: boolean;
    ip?: string;
    requestId?: string;
  }): Promise<void> {
    await this.redis.del(`session:${params.sessionHash}`);
    await this.redis.srem(`user_sessions:${params.userId}`, params.sessionHash);

    if (params.revokeTrustedDevice && params.trustedDeviceCookie) {
      const tdHash = hashWithPepper(this.env.SESSION_HMAC_SECRET, params.trustedDeviceCookie);
      await this.redis.del(`td:${tdHash}`);
      await this.redis.srem(`user_devices:${params.userId}`, tdHash);
    }

    await recordAudit(
      {
        actorId: params.userId,
        actorRole: params.role,
        eventType: 'auth.logout',
        resourceType: 'user',
        resourceId: params.userId,
        outcome: 'succeeded',
        ip: params.ip,
        requestId: params.requestId,
      },
      this.logger,
    );
  }
}
