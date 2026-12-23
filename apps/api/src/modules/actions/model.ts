import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';
import type { Action } from '@opspilot/shared';
import { docId, toIso, toIsoRequired } from '../../lib/serialize.js';

const dryRunResultSchema = new Schema(
  {
    summary: { type: String, required: true, maxlength: 2000 },
    expectedEffect: { type: String, required: true, maxlength: 2000 },
    affectedServices: { type: [String], default: [] },
    warnings: { type: [String], default: [] },
    reversible: { type: Boolean, required: true },
    simulatedAt: { type: Date, required: true },
  },
  { _id: false },
);

const actionSchema = new Schema(
  {
    orgId: { type: String, required: true, default: 'org-default', maxlength: 128 },
    incidentId: { type: String, required: true },
    type: {
      type: String,
      enum: ['restart', 'rollback', 'scale', 'feature_flag'],
      required: true,
    },
    params: { type: Schema.Types.Mixed, required: true },
    risk: { type: String, enum: ['low', 'medium', 'high'], required: true },
    currentVersion: { type: String, maxlength: 128, default: null },
    targetVersion: { type: String, maxlength: 128, default: null },
    actionHash: { type: String, maxlength: 128, default: null },
    idempotencyKey: { type: String, maxlength: 128, default: null },
    dryRunResult: { type: dryRunResultSchema, default: null },
    status: {
      type: String,
      enum: [
        'pending',
        'approved',
        'rejected',
        'expired',
        'executing',
        'verified',
        'unrecovered',
        'reverted',
        'failed',
      ],
      required: true,
      default: 'pending',
    },
    requestedBy: { type: String, required: true, maxlength: 160 },
    requestedById: { type: String, maxlength: 128, default: null },
    approvedBy: { type: String, maxlength: 160, default: null },
    approvedById: { type: String, maxlength: 128, default: null },
    rejectionReason: { type: String, maxlength: 1000, default: null },
    expiresAt: { type: Date, required: true },
    executedAt: { type: Date, default: null },
    verifiedAt: { type: Date, default: null },
    verificationSummary: { type: String, maxlength: 2000, default: null },
    rollbackPlan: { type: String, required: true, maxlength: 2000 },
    evidenceIds: { type: [String], default: [] },
  },
  {
    collection: 'actions',
    timestamps: true,
    versionKey: false,
  },
);

actionSchema.index({ orgId: 1, status: 1, expiresAt: 1 });
actionSchema.index({ orgId: 1, incidentId: 1, createdAt: -1 });
actionSchema.index({ status: 1, expiresAt: 1 });
actionSchema.index({ incidentId: 1, createdAt: -1 });

export type ActionDoc = InferSchemaType<typeof actionSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export const ActionModel: Model<ActionDoc> =
  (mongoose.models['Action'] as Model<ActionDoc> | undefined) ??
  mongoose.model<ActionDoc>('Action', actionSchema);

export function toActionDto(doc: ActionDoc): Action {
  return {
    id: docId(doc._id),
    orgId: doc.orgId ?? 'org-default',
    incidentId: doc.incidentId,
    type: doc.type,
    params: doc.params as Action['params'],
    risk: doc.risk,
    currentVersion: doc.currentVersion ?? null,
    targetVersion: doc.targetVersion ?? null,
    actionHash: doc.actionHash ?? null,
    idempotencyKey: doc.idempotencyKey ?? null,
    dryRunResult: doc.dryRunResult
      ? {
          summary: doc.dryRunResult.summary,
          expectedEffect: doc.dryRunResult.expectedEffect,
          affectedServices: [...doc.dryRunResult.affectedServices],
          warnings: [...doc.dryRunResult.warnings],
          reversible: doc.dryRunResult.reversible,
          simulatedAt: toIsoRequired(doc.dryRunResult.simulatedAt),
        }
      : null,
    status: doc.status,
    requestedBy: doc.requestedBy,
    approvedBy: doc.approvedBy ?? null,
    rejectionReason: doc.rejectionReason ?? null,
    expiresAt: toIsoRequired(doc.expiresAt),
    executedAt: toIso(doc.executedAt),
    verifiedAt: toIso(doc.verifiedAt),
    verificationSummary: doc.verificationSummary ?? null,
    rollbackPlan: doc.rollbackPlan,
    evidenceIds: [...doc.evidenceIds],
    createdAt: toIsoRequired(doc.createdAt),
    updatedAt: toIsoRequired(doc.updatedAt),
  };
}
