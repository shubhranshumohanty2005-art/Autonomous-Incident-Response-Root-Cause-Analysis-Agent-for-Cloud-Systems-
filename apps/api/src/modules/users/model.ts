import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';
import type { User } from '@opspilot/shared';
import { docId, toIso, toIsoRequired } from '../../lib/serialize.js';

const userSchema = new Schema(
  {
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
    lastLoginAt: { type: Date, default: null },
  },
  {
    collection: 'users',
    timestamps: true,
    versionKey: false,
  },
);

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
    orgId: 'org-default',
    firebaseUid: doc.firebaseUid,
    email: doc.email,
    name: doc.name,
    photo: doc.photo ?? null,
    role: doc.role,
    emailVerified: false,
    totpEnabled: false,
    lastLoginAt: toIso(doc.lastLoginAt),
    createdAt: toIsoRequired(doc.createdAt),
    updatedAt: toIsoRequired(doc.updatedAt),
  };
}
