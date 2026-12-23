import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';
import type { Service } from '@opspilot/shared';
import { docId, toIsoRequired } from '../../lib/serialize.js';

const serviceSchema = new Schema(
  {
    orgId: { type: String, required: true, default: 'org-default', maxlength: 128 },
    name: { type: String, required: true, trim: true, maxlength: 64, match: /^[a-z0-9-]+$/ },
    owner: { type: String, required: true, trim: true, maxlength: 120 },
    tier: { type: String, enum: ['tier-0', 'tier-1', 'tier-2', 'tier-3'], required: true },
    dependencies: { type: [String], default: [] },
    repo: { type: String, required: true, trim: true, maxlength: 300 },
    healthStatus: {
      type: String,
      enum: ['healthy', 'degraded', 'down', 'unknown'],
      required: true,
      default: 'unknown',
    },
    description: { type: String, maxlength: 500, default: undefined },
  },
  {
    collection: 'services',
    timestamps: true,
    versionKey: false,
  },
);

serviceSchema.index({ orgId: 1, tier: 1, healthStatus: 1 });
serviceSchema.index({ orgId: 1, name: 1 });
serviceSchema.index({ tier: 1, healthStatus: 1 });
serviceSchema.index({ name: 1 }, { unique: true });

export type ServiceDoc = InferSchemaType<typeof serviceSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export const ServiceModel: Model<ServiceDoc> =
  (mongoose.models['Service'] as Model<ServiceDoc> | undefined) ??
  mongoose.model<ServiceDoc>('Service', serviceSchema);

export function toServiceDto(doc: ServiceDoc): Service {
  return {
    id: docId(doc._id),
    name: doc.name,
    owner: doc.owner,
    tier: doc.tier,
    dependencies: [...doc.dependencies],
    repo: doc.repo,
    healthStatus: doc.healthStatus,
    ...(doc.description != null ? { description: doc.description } : {}),
    createdAt: toIsoRequired(doc.createdAt),
    updatedAt: toIsoRequired(doc.updatedAt),
  };
}
