import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';
import type { Evidence } from '@opspilot/shared';
import { docId, toIsoRequired } from '../../lib/serialize.js';

const NINETY_DAYS_SECONDS = 90 * 24 * 60 * 60;

const evidenceSchema = new Schema(
  {
    orgId: { type: String, required: true, default: 'org-default', maxlength: 128 },
    incidentId: { type: String, required: true },
    type: {
      type: String,
      enum: ['log', 'metric', 'trace', 'deploy', 'git_diff', 'runbook', 'postmortem', 'anomaly'],
      required: true,
    },
    query: { type: String, required: true, maxlength: 2000 },
    excerpt: { type: String, required: true, maxlength: 8000 },
    timeRange: {
      start: { type: Date, required: true },
      end: { type: Date, required: true },
    },
    sourceRef: { type: String, required: true, maxlength: 500 },
    service: { type: String, maxlength: 64, default: undefined },
    chunkId: { type: String, maxlength: 256, default: undefined },
    untrusted: { type: Boolean, default: true },
    createdAt: { type: Date, default: () => new Date() },
  },
  {
    collection: 'evidences',
    timestamps: false,
    versionKey: false,
  },
);

evidenceSchema.index({ orgId: 1, incidentId: 1, type: 1, createdAt: 1 });
evidenceSchema.index({ incidentId: 1, type: 1, createdAt: 1 });
evidenceSchema.index({ createdAt: 1 }, { expireAfterSeconds: NINETY_DAYS_SECONDS });

export type EvidenceDoc = InferSchemaType<typeof evidenceSchema> & { _id: Types.ObjectId };

export const EvidenceModel: Model<EvidenceDoc> =
  (mongoose.models['Evidence'] as Model<EvidenceDoc> | undefined) ??
  mongoose.model<EvidenceDoc>('Evidence', evidenceSchema);

export function toEvidenceDto(doc: EvidenceDoc): Evidence {
  const timeRange = doc.timeRange!;
  return {
    id: docId(doc._id),
    incidentId: doc.incidentId,
    type: doc.type,
    query: doc.query,
    excerpt: doc.excerpt,
    timeRange: {
      start: toIsoRequired(timeRange.start),
      end: toIsoRequired(timeRange.end),
    },
    sourceRef: doc.sourceRef,
    ...(doc.service != null ? { service: doc.service } : {}),
    ...(doc.chunkId != null ? { chunkId: doc.chunkId } : {}),
    untrusted: Boolean(doc.untrusted),
    createdAt: toIsoRequired(doc.createdAt),
  };
}
