import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';
import { generateOpaqueToken, hashWithPepper } from './crypto.js';
import type { RedisLike } from './redis.js';

const refreshTokenSchema = new Schema(
  {
    familyId: { type: String, required: true },
    orgId: { type: String, required: true },
    userId: { type: String, required: true },
    /** Peppered SHA-256 hash — raw refresh token is NEVER persisted. */
    tokenHash: { type: String, required: true },
    usedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    replacedByHash: { type: String, default: null },
    expiresAt: { type: Date, required: true },
    createdAt: { type: Date, default: () => new Date() },
  },
  {
    collection: 'refreshtokens',
    timestamps: false,
    versionKey: false,
  },
);

refreshTokenSchema.index({ tokenHash: 1 }, { unique: true });
refreshTokenSchema.index({ familyId: 1 });
refreshTokenSchema.index({ userId: 1, orgId: 1 });
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type RefreshTokenDoc = InferSchemaType<typeof refreshTokenSchema> & {
  _id: Types.ObjectId;
};

export const RefreshTokenModel: Model<RefreshTokenDoc> =
  (mongoose.models['RefreshToken'] as Model<RefreshTokenDoc> | undefined) ??
  mongoose.model<RefreshTokenDoc>('RefreshToken', refreshTokenSchema);

export interface IssuedRefreshToken {
  plaintextToken: string;
  tokenHash: string;
  familyId: string;
  expiresAt: Date;
}

export async function issueRefreshToken(params: {
  orgId: string;
  userId: string;
  pepper: string;
  ttlDays: number;
  familyId?: string;
}): Promise<IssuedRefreshToken> {
  const plaintextToken = `rft_${generateOpaqueToken(32)}`;
  const tokenHash = hashWithPepper(`${params.pepper}:refresh`, plaintextToken);
  const familyId = params.familyId ?? generateOpaqueToken(16);
  const expiresAt = new Date(Date.now() + params.ttlDays * 86_400_000);

  await RefreshTokenModel.create({
    familyId,
    orgId: params.orgId,
    userId: params.userId,
    tokenHash,
    usedAt: null,
    revokedAt: null,
    replacedByHash: null,
    expiresAt,
    createdAt: new Date(),
  });

  return { plaintextToken, tokenHash, familyId, expiresAt };
}

export async function revokeRefreshFamily(params: {
  familyId: string;
  redis?: RedisLike;
  userId?: string;
}): Promise<number> {
  const res = await RefreshTokenModel.updateMany(
    { familyId: params.familyId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );

  // Also revoke active Redis sessions bound to this family if tracked
  if (params.redis) {
    const familySessionsKey = `refresh_family_sessions:${params.familyId}`;
    const members = await params.redis.smembers(familySessionsKey);
    for (const sessionHash of members) {
      await params.redis.del(`session:${sessionHash}`);
      if (params.userId) {
        await params.redis.srem(`user_sessions:${params.userId}`, sessionHash);
      }
    }
    await params.redis.del(familySessionsKey);
  }

  return res.modifiedCount;
}

export async function bindSessionToRefreshFamily(
  redis: RedisLike,
  familyId: string,
  sessionHash: string,
  ttlSeconds: number,
): Promise<void> {
  const key = `refresh_family_sessions:${familyId}`;
  await redis.sadd(key, sessionHash);
  await redis.expire(key, ttlSeconds);
}

export type RotateRefreshResult =
  | {
      ok: true;
      userId: string;
      orgId: string;
      familyId: string;
      newToken: IssuedRefreshToken;
    }
  | {
      ok: false;
      code: 'REFRESH_TOKEN_INVALID' | 'REFRESH_TOKEN_EXPIRED' | 'REFRESH_TOKEN_REUSED';
      userId?: string;
      orgId?: string;
      familyId?: string;
    };

/**
 * Rotates a refresh token. If an already-used token is presented (reuse attack),
 * the ENTIRE token family and all linked sessions are revoked immediately!
 */
export async function rotateRefreshToken(params: {
  rawToken: string;
  pepper: string;
  ttlDays: number;
  redis: RedisLike;
}): Promise<RotateRefreshResult> {
  if (!params.rawToken || !params.rawToken.startsWith('rft_') || params.rawToken.length < 24) {
    return { ok: false, code: 'REFRESH_TOKEN_INVALID' };
  }
  const tokenHash = hashWithPepper(`${params.pepper}:refresh`, params.rawToken);
  const record = await RefreshTokenModel.findOne({ tokenHash });
  if (!record) {
    return { ok: false, code: 'REFRESH_TOKEN_INVALID' };
  }

  if (record.revokedAt) {
    // Already revoked — ensure whole family stays revoked
    await revokeRefreshFamily({
      familyId: record.familyId,
      redis: params.redis,
      userId: record.userId,
    });
    return {
      ok: false,
      code: 'REFRESH_TOKEN_REUSED',
      userId: record.userId,
      orgId: record.orgId,
      familyId: record.familyId,
    };
  }

  if (record.expiresAt.getTime() <= Date.now()) {
    return {
      ok: false,
      code: 'REFRESH_TOKEN_EXPIRED',
      userId: record.userId,
      orgId: record.orgId,
      familyId: record.familyId,
    };
  }

  // Atomically claim the token if unused; if already used, REUSE ATTACK detected!
  const now = new Date();
  const claimed = await RefreshTokenModel.findOneAndUpdate(
    { _id: record._id, usedAt: null, revokedAt: null },
    { $set: { usedAt: now } },
    { returnDocument: 'after' },
  );

  if (!claimed) {
    await revokeRefreshFamily({
      familyId: record.familyId,
      redis: params.redis,
      userId: record.userId,
    });
    return {
      ok: false,
      code: 'REFRESH_TOKEN_REUSED',
      userId: record.userId,
      orgId: record.orgId,
      familyId: record.familyId,
    };
  }

  const newToken = await issueRefreshToken({
    orgId: record.orgId,
    userId: record.userId,
    pepper: params.pepper,
    ttlDays: params.ttlDays,
    familyId: record.familyId,
  });

  await RefreshTokenModel.updateOne(
    { _id: record._id },
    { $set: { replacedByHash: newToken.tokenHash } },
  );

  return {
    ok: true,
    userId: record.userId,
    orgId: record.orgId,
    familyId: record.familyId,
    newToken,
  };
}
