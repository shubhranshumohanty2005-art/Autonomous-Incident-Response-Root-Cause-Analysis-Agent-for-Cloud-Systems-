import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';
import type { ApiKey } from '@opspilot/shared';
import { docId, toIso, toIsoRequired } from '../../lib/serialize.js';

const apiKeySchema = new Schema(
  {
    orgId: { type: String, required: true, default: 'org-default', maxlength: 128 },
    name: { type: String, required: true, maxlength: 120 },
    prefix: { type: String, required: true, minlength: 4, maxlength: 24 },
    /** Peppered SHA-256 hash — plaintext key is NEVER persisted. */
    keyHash: { type: String, required: true },
    scopes: {
      type: [String],
      enum: ['ingest:alerts', 'ingest:deploys', 'ingest:events', 'read:services'],
      required: true,
    },
    createdBy: { type: String, required: true },
    lastUsedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    createdAt: { type: Date, default: () => new Date() },
  },
  {
    collection: 'apikeys',
    timestamps: false,
    versionKey: false,
  },
);

apiKeySchema.index({ orgId: 1, revokedAt: 1 });
apiKeySchema.index({ prefix: 1 });
apiKeySchema.index({ revokedAt: 1 });
apiKeySchema.index({ keyHash: 1 }, { unique: true });

export type ApiKeyDoc = InferSchemaType<typeof apiKeySchema> & { _id: Types.ObjectId };

export const ApiKeyModel: Model<ApiKeyDoc> =
  (mongoose.models['ApiKey'] as Model<ApiKeyDoc> | undefined) ??
  mongoose.model<ApiKeyDoc>('ApiKey', apiKeySchema);

export function toApiKeyDto(doc: ApiKeyDoc): ApiKey {
  return {
    id: docId(doc._id),
    name: doc.name,
    prefix: doc.prefix,
    scopes: [...doc.scopes] as ApiKey['scopes'],
    createdBy: doc.createdBy,
    lastUsedAt: toIso(doc.lastUsedAt),
    expiresAt: toIso(doc.expiresAt),
    revokedAt: toIso(doc.revokedAt),
    createdAt: toIsoRequired(doc.createdAt),
  };
}
