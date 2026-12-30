import {
  TotpSetupResponseSchema,
  type User,
} from '@opspilot/shared';
import type { Logger } from 'pino';
import type { z } from 'zod';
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
import {
  bindSessionToRefreshFamily,
  issueRefreshToken,
  revokeRefreshFamily,
  rotateRefreshToken,
} from '../../lib/refreshTokens.js';
import {
  buildOtpauthUri,
  decryptTotpSecret,
  encryptTotpSecret,
  findMatchingRecoveryCodeIndex,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  verifyTotpCode,
} from '../../lib/totp.js';
import type { StoredSession } from '../../middleware/auth.js';
import { recordAudit } from '../audit/service.js';
import { toUserDto, UserModel } from '../users/model.js';
import type { FirebaseTokenVerifier } from './firebase.js';
import type { OtpMailer } from './mailer.js';

interface StoredOtpChallenge {
  userId: string;
  orgId: string;
  email: string;
  digest: string;
  attempts: number;
  createdAt: string;
}

interface StoredTrustedDevice {
  userId: string;
  orgId: string;
  createdAt: string;
  expiresAt: string;
}

interface StoredTotpLoginChallenge {
  userId: string;
  orgId: string;
  email: string;
  attempts: number;
  createdAt: string;
}

export interface SessionInitResult {
  status: 'otp_required' | 'totp_required' | 'authenticated';
  challengeId?: string;
  emailMasked: string;
  resendAfterSeconds: number;
  user?: User;
  sessionToken?: string;
  refreshToken?: string;
  csrfToken?: string;
}

export interface VerifyOtpResult {
  status: 'authenticated';
  user: User;
  sessionToken: string;
  refreshToken: string;
  csrfToken: string;
  trustedDeviceToken?: string;
  trustedDeviceExpiresAt: string | null;
}

export interface RefreshSessionResult {
  status: 'authenticated';
  user: User;
  sessionToken: string;
  refreshToken: string;
  csrfToken: string;
}

const GENERIC_AUTH_ERROR = 'Authentication failed';
const GENERIC_OTP_ERROR = 'Invalid or expired verification code';
const GENERIC_TOTP_ERROR = 'Invalid or already used authenticator code';

export function resolveTotpMasterKey(
  env: Pick<AppEnv, 'TOTP_ENCRYPTION_KEY' | 'SESSION_HMAC_SECRET'>,
): string {
  return env.TOTP_ENCRYPTION_KEY && env.TOTP_ENCRYPTION_KEY.length >= 16
    ? env.TOTP_ENCRYPTION_KEY
    : env.SESSION_HMAC_SECRET;
}

export class AuthService {
  private readonly adminEmails: Set<string>;
  private readonly defaultOrgId: string;

  constructor(
    private readonly env: Pick<
      AppEnv,
      | 'ADMIN_EMAILS'
      | 'DEFAULT_ORG_ID'
      | 'OTP_HMAC_SECRET'
      | 'SESSION_HMAC_SECRET'
      | 'TOTP_ENCRYPTION_KEY'
      | 'SESSION_TTL_HOURS'
      | 'REFRESH_TOKEN_TTL_DAYS'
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
    this.defaultOrgId = env.DEFAULT_ORG_ID || 'org-default';
  }

  private otpDigest(challengeId: string, code: string): string {
    return hmacSha256Hex(this.env.OTP_HMAC_SECRET, `${challengeId}:${code}`);
  }

  private get totpMasterKey(): string {
    return resolveTotpMasterKey(this.env);
  }

  private async upsertUser(identity: {
    uid: string;
    email: string;
    emailVerified?: boolean;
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
        orgId: this.defaultOrgId,
        firebaseUid: identity.uid,
        email,
        name: identity.name,
        photo: identity.photo,
        role: shouldBeAdmin ? 'admin' : 'viewer',
        emailVerified: Boolean(identity.emailVerified),
        lastLoginAt: null,
      });
    } else {
      user.firebaseUid = identity.uid;
      user.email = email;
      user.name = identity.name;
      if (identity.photo !== null) user.photo = identity.photo;
      if (identity.emailVerified) user.emailVerified = true;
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
    existingFamilyId?: string,
  ): Promise<{ sessionToken: string; refreshToken: string; csrfToken: string; familyId: string }> {
    const sessionToken = generateOpaqueToken(32);
    const sessionHash = hashWithPepper(this.env.SESSION_HMAC_SECRET, sessionToken);
    const csrfToken = generateOpaqueToken(24);
    const ttlSeconds = this.env.SESSION_TTL_HOURS * 3600;

    const refresh = existingFamilyId
      ? { plaintextToken: '', familyId: existingFamilyId }
      : await issueRefreshToken({
          orgId: userDto.orgId,
          userId: userDto.id,
          pepper: this.env.SESSION_HMAC_SECRET,
          ttlDays: this.env.REFRESH_TOKEN_TTL_DAYS,
        });

    const payload: StoredSession = {
      userId: userDto.id,
      orgId: userDto.orgId,
      firebaseUid: userDto.firebaseUid,
      email: userDto.email,
      name: userDto.name,
      role: userDto.role,
      csrfToken,
      trustedDevice,
      refreshFamilyId: refresh.familyId,
      createdAt: new Date().toISOString(),
    };

    await this.redis.set(`session:${sessionHash}`, JSON.stringify(payload), { ex: ttlSeconds });
    await this.redis.sadd(`user_sessions:${userDto.id}`, sessionHash);
    await this.redis.expire(`user_sessions:${userDto.id}`, ttlSeconds);
    await bindSessionToRefreshFamily(
      this.redis,
      refresh.familyId,
      sessionHash,
      this.env.REFRESH_TOKEN_TTL_DAYS * 86_400,
    );

    return {
      sessionToken,
      refreshToken: refresh.plaintextToken,
      csrfToken,
      familyId: refresh.familyId,
    };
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
          orgId: this.defaultOrgId,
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

    // If TOTP authenticator is enabled, ALWAYS require a 6-digit TOTP (or recovery code)
    // before issuing a dashboard session — even on a previously trusted device.
    if (userDoc.totpEnabled && userDoc.totpSecretEncrypted) {
      await this.checkLockout(userDto.id);

      const challengeId = generateOpaqueToken(16);
      const challenge: StoredTotpLoginChallenge = {
        userId: userDto.id,
        orgId: userDto.orgId,
        email: userDto.email,
        attempts: 0,
        createdAt: new Date().toISOString(),
      };

      await this.redis.set(`totp:chal:${challengeId}`, JSON.stringify(challenge), {
        ex: this.env.OTP_TTL_SECONDS,
      });

      await recordAudit(
        {
          orgId: userDto.orgId,
          actorId: userDto.id,
          actorRole: userDto.role,
          eventType: 'auth.login.totp_required',
          resourceType: 'user',
          resourceId: userDto.id,
          outcome: 'succeeded',
          ip: meta.ip,
          requestId: meta.requestId,
        },
        this.logger,
      );

      return {
        status: 'totp_required',
        challengeId,
        emailMasked: maskEmail(userDto.email),
        resendAfterSeconds: 0,
      };
    }

    // Check revocable 7-day trusted-device cookie (only when TOTP is not enabled)
    const isTrusted = await this.checkTrustedDevice(userDto.id, trustedDeviceCookie);
    if (isTrusted) {
      userDoc.lastLoginAt = new Date();
      await userDoc.save();
      const updatedDto = toUserDto(userDoc);
      const { sessionToken, refreshToken, csrfToken } = await this.issueSession(updatedDto, true);
      await recordAudit(
        {
          orgId: updatedDto.orgId,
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
        refreshToken,
        csrfToken,
      };
    }

    await this.checkLockout(userDto.id);
    await this.enforceSendRateLimit(userDto.id);

    const challengeId = generateOpaqueToken(16);
    const code = generateOtpCode();
    const challenge: StoredOtpChallenge = {
      userId: userDto.id,
      orgId: userDto.orgId,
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
        orgId: userDto.orgId,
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
    if (!challenge.orgId) {
      throw Errors.unauthorized(GENERIC_OTP_ERROR, 'INVALID_OTP');
    }
    const orgId = challenge.orgId;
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
            orgId,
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
          orgId,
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
    userDoc.emailVerified = true;
    await userDoc.save();
    const userDto = toUserDto(userDoc);

    const { sessionToken, refreshToken, csrfToken } = await this.issueSession(userDto, trustDevice);

    let trustedDeviceToken: string | undefined;
    let trustedDeviceExpiresAt: string | null = null;

    if (trustDevice) {
      trustedDeviceToken = generateOpaqueToken(32);
      const tdHash = hashWithPepper(this.env.SESSION_HMAC_SECRET, trustedDeviceToken);
      const tdTtlSeconds = this.env.TRUSTED_DEVICE_TTL_DAYS * 86400;
      const expiresAt = new Date(Date.now() + tdTtlSeconds * 1000).toISOString();
      const tdRecord: StoredTrustedDevice = {
        userId: userDto.id,
        orgId: userDto.orgId,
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
        orgId: userDto.orgId,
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
      refreshToken,
      csrfToken,
      trustedDeviceToken,
      trustedDeviceExpiresAt,
    };
  }

  public async verifyLoginTotp(params: {
    challengeId: string;
    code?: string;
    recoveryCode?: string;
    nowMs?: number;
    ip?: string;
    requestId?: string;
  }): Promise<VerifyOtpResult> {
    const chalKey = `totp:chal:${params.challengeId}`;
    const raw = await this.redis.get(chalKey);
    if (!raw) {
      throw Errors.unauthorized(GENERIC_TOTP_ERROR, 'INVALID_TOTP');
    }

    const challenge = JSON.parse(raw) as StoredTotpLoginChallenge;
    if (!challenge.orgId) {
      throw Errors.unauthorized(GENERIC_TOTP_ERROR, 'INVALID_TOTP');
    }
    const orgId = challenge.orgId;
    await this.checkLockout(challenge.userId);

    const userDoc = await UserModel.findOne({ _id: challenge.userId, orgId });
    if (!userDoc || !userDoc.totpEnabled || !userDoc.totpSecretEncrypted) {
      await this.redis.del(chalKey);
      throw Errors.unauthorized(GENERIC_TOTP_ERROR, 'INVALID_TOTP');
    }

    const handleFailure = async (
      eventType: string,
      errorCode: 'INVALID_TOTP' | 'TOTP_REPLAYED' | 'INVALID_RECOVERY_CODE',
      message: string,
    ): Promise<never> => {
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
        await this.redis.del(chalKey);
        await recordAudit(
          {
            orgId,
            actorId: challenge.userId,
            actorRole: userDoc.role,
            eventType: 'auth.login.totp_locked',
            resourceType: 'user',
            resourceId: challenge.userId,
            outcome: 'denied',
            ip: params.ip,
            requestId: params.requestId,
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
          orgId,
          actorId: challenge.userId,
          actorRole: userDoc.role,
          eventType,
          resourceType: 'user',
          resourceId: challenge.userId,
          outcome: 'denied',
          ip: params.ip,
          requestId: params.requestId,
        },
        this.logger,
      );

      throw Errors.unauthorized(message, errorCode);
    };

    let usedRecovery = false;
    let remainingRecoveryCodes: number | undefined;

    if (params.recoveryCode) {
      const hashes = [...(userDoc.totpRecoveryCodeHashes ?? [])];
      const idx = findMatchingRecoveryCodeIndex(
        this.env.SESSION_HMAC_SECRET,
        params.recoveryCode,
        hashes,
      );
      if (idx === -1) {
        return handleFailure(
          'auth.login.recovery_failed',
          'INVALID_RECOVERY_CODE',
          'Invalid or already used recovery code',
        );
      }
      const matchedHash = hashes[idx]!;
      const pulled = await UserModel.findOneAndUpdate(
        { _id: userDoc._id, orgId, totpRecoveryCodeHashes: matchedHash },
        { $pull: { totpRecoveryCodeHashes: matchedHash } },
        { returnDocument: 'after' },
      );
      if (!pulled) {
        return handleFailure(
          'auth.login.recovery_failed',
          'INVALID_RECOVERY_CODE',
          'Invalid or already used recovery code',
        );
      }
      usedRecovery = true;
      remainingRecoveryCodes = pulled!.totpRecoveryCodeHashes.length;
    } else if (params.code) {
      const secretBase32 = decryptTotpSecret(userDoc.totpSecretEncrypted, this.totpMasterKey);
      const check = verifyTotpCode({
        secretBase32,
        code: params.code,
        nowMs: params.nowMs,
        windowSteps: 1,
        lastUsedStep: userDoc.totpLastUsedStep ?? null,
      });
      if (!check.valid) {
        return handleFailure(
          check.reason === 'replayed_step'
            ? 'auth.login.totp_replay_blocked'
            : 'auth.login.totp_failed',
          check.reason === 'replayed_step' ? 'TOTP_REPLAYED' : 'INVALID_TOTP',
          GENERIC_TOTP_ERROR,
        );
      }
      const updated = await UserModel.findOneAndUpdate(
        { _id: userDoc._id, orgId, totpLastUsedStep: userDoc.totpLastUsedStep ?? null },
        { $set: { totpLastUsedStep: check.matchedStep } },
        { returnDocument: 'after' },
      );
      if (!updated) {
        return handleFailure(
          'auth.login.totp_replay_blocked',
          'TOTP_REPLAYED',
          GENERIC_TOTP_ERROR,
        );
      }
    } else {
      throw Errors.unauthorized(GENERIC_TOTP_ERROR, 'INVALID_TOTP');
    }

    // Consume login challenge (strictly single-use)
    const deletedCount = await this.redis.del(chalKey);
    if (deletedCount !== 1) {
      throw Errors.unauthorized(GENERIC_TOTP_ERROR, 'INVALID_TOTP');
    }
    await this.redis.del(`otp:fails:${challenge.userId}`);

    const refreshedUserDoc = await UserModel.findOneAndUpdate(
      { _id: userDoc._id, orgId },
      { $set: { lastLoginAt: new Date(), emailVerified: true } },
      { returnDocument: 'after' },
    );
    const userDto = toUserDto(refreshedUserDoc ?? userDoc);

    const { sessionToken, refreshToken, csrfToken } = await this.issueSession(userDto, false);
    const sessionHash = hashWithPepper(this.env.SESSION_HMAC_SECRET, sessionToken);
    await this.redis.set(`mfa_verified:${sessionHash}`, new Date().toISOString(), {
      ex: 300,
    });

    await recordAudit(
      {
        orgId: userDto.orgId,
        actorId: userDto.id,
        actorRole: userDto.role,
        eventType: usedRecovery ? 'auth.login.recovery_used' : 'auth.login.totp_verified',
        resourceType: 'user',
        resourceId: userDto.id,
        outcome: 'succeeded',
        ip: params.ip,
        requestId: params.requestId,
        metadata:
          remainingRecoveryCodes !== undefined ? { remainingRecoveryCodes } : undefined,
      },
      this.logger,
    );

    return {
      status: 'authenticated',
      user: userDto,
      sessionToken,
      refreshToken,
      csrfToken,
      trustedDeviceExpiresAt: null,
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
    if (!challenge.orgId) {
      throw Errors.unauthorized(GENERIC_OTP_ERROR, 'INVALID_OTP');
    }
    const orgId = challenge.orgId;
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
        orgId,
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

  public async refreshSession(
    rawRefreshToken: string | undefined,
    meta: { ip?: string; requestId?: string },
  ): Promise<RefreshSessionResult> {
    if (!rawRefreshToken) {
      throw Errors.unauthorized('Refresh token required', 'REFRESH_TOKEN_MISSING');
    }

    const rotated = await rotateRefreshToken({
      rawToken: rawRefreshToken,
      pepper: this.env.SESSION_HMAC_SECRET,
      ttlDays: this.env.REFRESH_TOKEN_TTL_DAYS,
      redis: this.redis,
    });

    if (!rotated.ok) {
      if (rotated.code === 'REFRESH_TOKEN_REUSED') {
        await recordAudit(
          {
            orgId: rotated.orgId ?? this.defaultOrgId,
            actorId: rotated.userId ?? 'unknown',
            actorRole: 'system',
            eventType: 'auth.refresh_token.reuse_detected',
            resourceType: 'refresh_family',
            resourceId: rotated.familyId ?? 'unknown',
            outcome: 'denied',
            ip: meta.ip,
            requestId: meta.requestId,
            metadata: { action: 'family_revoked' },
          },
          this.logger,
        );
      }
      throw Errors.unauthorized(
        rotated.code === 'REFRESH_TOKEN_REUSED'
          ? 'Session revoked due to refresh token reuse'
          : 'Invalid or expired refresh token',
        rotated.code,
      );
    }

    const userDoc = await UserModel.findById(rotated.userId);
    if (!userDoc) {
      throw Errors.unauthorized(GENERIC_AUTH_ERROR, 'AUTH_FAILED');
    }
    const userDto = toUserDto(userDoc);
    const issued = await this.issueSession(userDto, false, rotated.familyId);

    await recordAudit(
      {
        orgId: userDto.orgId,
        actorId: userDto.id,
        actorRole: userDto.role,
        eventType: 'auth.refresh_token.rotated',
        resourceType: 'user',
        resourceId: userDto.id,
        outcome: 'succeeded',
        ip: meta.ip,
        requestId: meta.requestId,
      },
      this.logger,
    );

    return {
      status: 'authenticated',
      user: userDto,
      sessionToken: issued.sessionToken,
      refreshToken: rotated.newToken.plaintextToken,
      csrfToken: issued.csrfToken,
    };
  }

  public async setupTotp(params: {
    userId: string;
    orgId: string;
    ip?: string;
    requestId?: string;
  }): Promise<z.infer<typeof TotpSetupResponseSchema>> {
    const userDoc = await UserModel.findOne({ _id: params.userId, orgId: params.orgId });
    if (!userDoc) {
      throw Errors.notFound('User not found', 'USER_NOT_FOUND');
    }

    const secretBase32 = generateTotpSecret(20);
    const encrypted = encryptTotpSecret(secretBase32, this.totpMasterKey);
    const recoveryCodes = generateRecoveryCodes(10);
    const recoveryHashes = recoveryCodes.map((c) => hashRecoveryCode(this.env.SESSION_HMAC_SECRET, c));

    userDoc.totpPendingSecretEncrypted = encrypted;
    userDoc.totpPendingRecoveryCodeHashes = recoveryHashes;
    await userDoc.save();

    await recordAudit(
      {
        orgId: params.orgId,
        actorId: params.userId,
        actorRole: userDoc.role,
        eventType: 'auth.totp.setup_initiated',
        resourceType: 'user',
        resourceId: params.userId,
        outcome: 'succeeded',
        ip: params.ip,
        requestId: params.requestId,
      },
      this.logger,
    );

    return TotpSetupResponseSchema.parse({
      otpauthUri: buildOtpauthUri({
        issuer: 'OpsPilot',
        accountName: userDoc.email,
        secretBase32,
      }),
      manualEntryKey: secretBase32,
      recoveryCodes,
    });
  }

  public async cancelTotpSetup(params: {
    userId: string;
    orgId: string;
    ip?: string;
    requestId?: string;
  }): Promise<{ cancelled: true; invalidatedPending: boolean }> {
    const userDoc = await UserModel.findOne({ _id: params.userId, orgId: params.orgId });
    if (!userDoc) {
      throw Errors.notFound('User not found', 'USER_NOT_FOUND');
    }

    const hadPending = Boolean(
      userDoc.totpPendingSecretEncrypted ||
        (userDoc.totpPendingRecoveryCodeHashes && userDoc.totpPendingRecoveryCodeHashes.length > 0),
    );
    userDoc.totpPendingSecretEncrypted = null;
    userDoc.totpPendingRecoveryCodeHashes = [];
    await userDoc.save();

    await recordAudit(
      {
        orgId: params.orgId,
        actorId: params.userId,
        actorRole: userDoc.role,
        eventType: 'auth.totp.setup_cancelled',
        resourceType: 'user',
        resourceId: params.userId,
        outcome: 'succeeded',
        ip: params.ip,
        requestId: params.requestId,
        metadata: { invalidatedPending: hadPending },
      },
      this.logger,
    );

    return { cancelled: true, invalidatedPending: hadPending };
  }

  public async confirmTotp(params: {
    userId: string;
    orgId: string;
    code: string;
    nowMs?: number;
    ip?: string;
    requestId?: string;
  }): Promise<{ totpEnabled: true; recoveryCodesRemaining: number }> {
    const userDoc = await UserModel.findOne({ _id: params.userId, orgId: params.orgId });
    if (!userDoc || !userDoc.totpPendingSecretEncrypted) {
      throw Errors.conflict('No pending TOTP setup found for this user', 'TOTP_SETUP_MISSING');
    }

    const secretBase32 = decryptTotpSecret(userDoc.totpPendingSecretEncrypted, this.totpMasterKey);
    const result = verifyTotpCode({
      secretBase32,
      code: params.code,
      nowMs: params.nowMs,
      windowSteps: 1,
    });

    if (!result.valid) {
      await recordAudit(
        {
          orgId: params.orgId,
          actorId: params.userId,
          actorRole: userDoc.role,
          eventType: 'auth.totp.confirm_failed',
          resourceType: 'user',
          resourceId: params.userId,
          outcome: 'denied',
          ip: params.ip,
          requestId: params.requestId,
        },
        this.logger,
      );
      throw Errors.unauthorized(GENERIC_TOTP_ERROR, 'INVALID_TOTP');
    }

    userDoc.totpSecretEncrypted = userDoc.totpPendingSecretEncrypted;
    userDoc.totpRecoveryCodeHashes = [...(userDoc.totpPendingRecoveryCodeHashes ?? [])];
    userDoc.totpPendingSecretEncrypted = null;
    userDoc.totpPendingRecoveryCodeHashes = [];
    userDoc.totpEnabled = true;
    userDoc.totpLastUsedStep = result.matchedStep;
    await userDoc.save();

    await recordAudit(
      {
        orgId: params.orgId,
        actorId: params.userId,
        actorRole: userDoc.role,
        eventType: 'auth.totp.enabled',
        resourceType: 'user',
        resourceId: params.userId,
        outcome: 'succeeded',
        ip: params.ip,
        requestId: params.requestId,
      },
      this.logger,
    );

    return {
      totpEnabled: true,
      recoveryCodesRemaining: userDoc.totpRecoveryCodeHashes.length,
    };
  }

  public async verifyTotp(params: {
    userId: string;
    orgId: string;
    code: string;
    sessionHash?: string;
    nowMs?: number;
    ip?: string;
    requestId?: string;
  }): Promise<{ verified: true; matchedStep: number }> {
    const userDoc = await UserModel.findOne({ _id: params.userId, orgId: params.orgId });
    if (!userDoc || !userDoc.totpEnabled || !userDoc.totpSecretEncrypted) {
      throw Errors.conflict('TOTP is not enabled for this user', 'TOTP_NOT_ENABLED');
    }

    const secretBase32 = decryptTotpSecret(userDoc.totpSecretEncrypted, this.totpMasterKey);
    const result = verifyTotpCode({
      secretBase32,
      code: params.code,
      nowMs: params.nowMs,
      windowSteps: 1,
      lastUsedStep: userDoc.totpLastUsedStep ?? null,
    });

    if (!result.valid) {
      await recordAudit(
        {
          orgId: params.orgId,
          actorId: params.userId,
          actorRole: userDoc.role,
          eventType:
            result.reason === 'replayed_step' ? 'auth.totp.replay_blocked' : 'auth.totp.failed',
          resourceType: 'user',
          resourceId: params.userId,
          outcome: 'denied',
          ip: params.ip,
          requestId: params.requestId,
        },
        this.logger,
      );
      throw Errors.unauthorized(GENERIC_TOTP_ERROR, result.reason === 'replayed_step' ? 'TOTP_REPLAYED' : 'INVALID_TOTP');
    }

    // Atomic update prevents concurrent replay of the same step
    const updated = await UserModel.findOneAndUpdate(
      {
        _id: userDoc._id,
        totpLastUsedStep: userDoc.totpLastUsedStep ?? null,
      },
      { $set: { totpLastUsedStep: result.matchedStep } },
      { returnDocument: 'after' },
    );

    if (!updated) {
      throw Errors.unauthorized(GENERIC_TOTP_ERROR, 'TOTP_REPLAYED');
    }

    if (params.sessionHash) {
      await this.redis.set(`mfa_verified:${params.sessionHash}`, new Date().toISOString(), {
        ex: 300,
      });
    }

    await recordAudit(
      {
        orgId: params.orgId,
        actorId: params.userId,
        actorRole: userDoc.role,
        eventType: 'auth.totp.verified',
        resourceType: 'user',
        resourceId: params.userId,
        outcome: 'succeeded',
        ip: params.ip,
        requestId: params.requestId,
      },
      this.logger,
    );

    return { verified: true, matchedStep: result.matchedStep };
  }

  public async verifyRecoveryCode(params: {
    userId: string;
    orgId: string;
    recoveryCode: string;
    sessionHash?: string;
    ip?: string;
    requestId?: string;
  }): Promise<{ verified: true; remainingRecoveryCodes: number }> {
    const userDoc = await UserModel.findOne({ _id: params.userId, orgId: params.orgId });
    if (!userDoc || !userDoc.totpEnabled) {
      throw Errors.conflict('TOTP is not enabled for this user', 'TOTP_NOT_ENABLED');
    }

    const hashes = [...(userDoc.totpRecoveryCodeHashes ?? [])];
    const idx = findMatchingRecoveryCodeIndex(
      this.env.SESSION_HMAC_SECRET,
      params.recoveryCode,
      hashes,
    );
    if (idx === -1) {
      await recordAudit(
        {
          orgId: params.orgId,
          actorId: params.userId,
          actorRole: userDoc.role,
          eventType: 'auth.totp.recovery_failed',
          resourceType: 'user',
          resourceId: params.userId,
          outcome: 'denied',
          ip: params.ip,
          requestId: params.requestId,
        },
        this.logger,
      );
      throw Errors.unauthorized('Invalid or already used recovery code', 'INVALID_RECOVERY_CODE');
    }

    const matchedHash = hashes[idx]!;
    // Atomic pull guarantees single-use even under concurrent requests
    const updated = await UserModel.findOneAndUpdate(
      { _id: userDoc._id, totpRecoveryCodeHashes: matchedHash },
      { $pull: { totpRecoveryCodeHashes: matchedHash } },
      { returnDocument: 'after' },
    );

    if (!updated) {
      throw Errors.unauthorized('Invalid or already used recovery code', 'INVALID_RECOVERY_CODE');
    }

    if (params.sessionHash) {
      await this.redis.set(`mfa_verified:${params.sessionHash}`, new Date().toISOString(), {
        ex: 300,
      });
    }

    await recordAudit(
      {
        orgId: params.orgId,
        actorId: params.userId,
        actorRole: userDoc.role,
        eventType: 'auth.totp.recovery_used',
        resourceType: 'user',
        resourceId: params.userId,
        outcome: 'succeeded',
        ip: params.ip,
        requestId: params.requestId,
        metadata: { remainingRecoveryCodes: updated.totpRecoveryCodeHashes.length },
      },
      this.logger,
    );

    return {
      verified: true,
      remainingRecoveryCodes: updated.totpRecoveryCodeHashes.length,
    };
  }

  public async logout(params: {
    sessionHash: string;
    userId: string;
    orgId?: string;
    role: User['role'];
    refreshFamilyId?: string;
    trustedDeviceCookie?: string;
    revokeTrustedDevice?: boolean;
    ip?: string;
    requestId?: string;
  }): Promise<void> {
    await this.redis.del(`session:${params.sessionHash}`, `mfa_verified:${params.sessionHash}`);
    await this.redis.srem(`user_sessions:${params.userId}`, params.sessionHash);

    if (params.refreshFamilyId) {
      await revokeRefreshFamily({
        familyId: params.refreshFamilyId,
        redis: this.redis,
        userId: params.userId,
      });
    }

    if (params.revokeTrustedDevice && params.trustedDeviceCookie) {
      const tdHash = hashWithPepper(this.env.SESSION_HMAC_SECRET, params.trustedDeviceCookie);
      await this.redis.del(`td:${tdHash}`);
      await this.redis.srem(`user_devices:${params.userId}`, tdHash);
    }

    await recordAudit(
      {
        orgId: params.orgId ?? this.defaultOrgId,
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
