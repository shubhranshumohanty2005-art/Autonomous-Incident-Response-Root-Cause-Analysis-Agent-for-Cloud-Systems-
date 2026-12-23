import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';
import type { Deployment } from '@opspilot/shared';
import { docId, toIsoRequired } from '../../lib/serialize.js';

const NINETY_DAYS_SECONDS = 90 * 24 * 60 * 60;

const deploymentSchema = new Schema(
  {
    orgId: { type: String, required: true, default: 'org-default', maxlength: 128 },
    service: { type: String, required: true, maxlength: 64 },
    commitSha: { type: String, required: true, minlength: 7, maxlength: 64 },
    previousSha: { type: String, default: null, maxlength: 64 },
    author: { type: String, required: true, maxlength: 160 },
    diffSummary: { type: String, required: true, maxlength: 4000 },
    status: {
      type: String,
      enum: ['pending', 'succeeded', 'failed', 'rolled_back'],
      required: true,
    },
    deployedAt: { type: Date, required: true },
    version: { type: String, maxlength: 64, default: undefined },
  },
  {
    collection: 'deployments',
    timestamps: false,
    versionKey: false,
  },
);

deploymentSchema.index({ orgId: 1, service: 1, deployedAt: -1 });
deploymentSchema.index({ service: 1, deployedAt: -1 });
deploymentSchema.index({ commitSha: 1 });
deploymentSchema.index({ service: 1, commitSha: 1 }, { unique: true });
deploymentSchema.index({ deployedAt: 1 }, { expireAfterSeconds: NINETY_DAYS_SECONDS });

export type DeploymentDoc = InferSchemaType<typeof deploymentSchema> & { _id: Types.ObjectId };

export const DeploymentModel: Model<DeploymentDoc> =
  (mongoose.models['Deployment'] as Model<DeploymentDoc> | undefined) ??
  mongoose.model<DeploymentDoc>('Deployment', deploymentSchema);

export function toDeploymentDto(doc: DeploymentDoc): Deployment {
  return {
    id: docId(doc._id),
    service: doc.service,
    commitSha: doc.commitSha,
    previousSha: doc.previousSha ?? null,
    author: doc.author,
    diffSummary: doc.diffSummary,
    status: doc.status,
    deployedAt: toIsoRequired(doc.deployedAt),
    ...(doc.version != null ? { version: doc.version } : {}),
  };
}
