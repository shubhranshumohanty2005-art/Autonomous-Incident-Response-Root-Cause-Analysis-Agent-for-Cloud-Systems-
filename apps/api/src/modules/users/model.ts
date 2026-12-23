import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';
import type { User } from '@opspilot/shared';
import { docId, toIso, toIsoRequired } from '../../lib/serialize.js';

const userSchema = new Schema(
  {
    orgId: { type: String, required: true, default: 'org-default', maxlength: 128 },
    firebaseUid: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    photo: { type: String, default: null },
    role: {
      type: String,
      enum: ['viewer', 'operator', 'responder', 'approver', 'admin'],
      required: true,
      default: 'viewer',
    },
    emailVerified: { type: Boolean, default: false },
    totpEnabled: { type: Boolean, default: false },
    /** AES-256-GCM encrypted RFC 6238 Base32 secret at rest. NEVER exposed in DTOs. */
    totpSecretEncrypted: { type: String, default: null },
    totpPendingSecretEncrypted: { type: String, default: null },
    totpLastUsedStep: { type: Number, default: null },
    totpRecoveryCodeHashes: { type: [String], default: [] },
    totpPendingRecoveryCodeHashes: { type: [String], default: [] },
    lastLoginAt: { type: Date, default: null },
  },
  {
    collection: 'users',
    timestamps: true,
    versionKey: false,
  },
);

userSchema.index({ orgId: 1, role: 1 });
userSchema.index({ role: 1 });
userSchema.index({ firebaseUid: 1 }, { unique: true });
userSchema.index({ email: 1 }, { unique: true });

export type UserDoc = InferSchemaType<typeof userSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export const UserModel: Model<UserDoc> =
  (mongoose.models['User'] as Model<UserDoc> | undefined) ??
  mongoose.model<UserDoc>('User', userSchema);

export function toUserDto(doc: UserDoc): User {
  return {
    id: docId(doc._id),
    orgId: doc.orgId ?? 'org-default',
    firebaseUid: doc.firebaseUid,
    email: doc.email,
    name: doc.name,
    photo: doc.photo ?? null,
    role: doc.role,
    emailVerified: Boolean(doc.emailVerified),
    totpEnabled: Boolean(doc.totpEnabled),
    lastLoginAt: toIso(doc.lastLoginAt),
    createdAt: toIsoRequired(doc.createdAt),
    updatedAt: toIsoRequired(doc.updatedAt),
  };
}
