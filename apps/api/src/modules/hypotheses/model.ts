import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';
import type { Hypothesis } from '@opspilot/shared';
import { docId, toIsoRequired } from '../../lib/serialize.js';

const scoreBreakdownSchema = new Schema(
  {
    anomalyStrength: { type: Number, min: 0, max: 1, required: true },
    onsetOrder: { type: Number, min: 0, max: 1, required: true },
    graphPosition: { type: Number, min: 0, max: 1, required: true },
    deployProximity: { type: Number, min: 0, max: 1, required: true },
    logNovelty: { type: Number, min: 0, max: 1, required: true },
    similarIncident: { type: Number, min: 0, max: 1, required: true },
  },
  { _id: false },
);

const hypothesisSchema = new Schema(
  {
    orgId: { type: String, required: true, default: 'org-default', maxlength: 128 },
    incidentId: { type: String, required: true },
    culprit: { type: String, required: true, maxlength: 200 },
    summary: { type: String, required: true, maxlength: 2000 },
    score: { type: Number, min: 0, max: 1, required: true },
    rank: { type: Number, min: 1, required: true },
    scoreBreakdown: { type: scoreBreakdownSchema, required: true },
    evidenceIds: { type: [String], default: [] },
    counterEvidenceIds: { type: [String], default: [] },
    criticStatus: {
      type: String,
      enum: ['pending', 'supported', 'weak', 'rejected'],
      default: 'pending',
    },
    criticNote: { type: String, maxlength: 1000, default: undefined },
    createdAt: { type: Date, default: () => new Date() },
  },
  {
    collection: 'hypotheses',
    timestamps: false,
    versionKey: false,
  },
);

hypothesisSchema.index({ orgId: 1, incidentId: 1, rank: 1 });
hypothesisSchema.index({ incidentId: 1, rank: 1 });

export type HypothesisDoc = InferSchemaType<typeof hypothesisSchema> & { _id: Types.ObjectId };

export const HypothesisModel: Model<HypothesisDoc> =
  (mongoose.models['Hypothesis'] as Model<HypothesisDoc> | undefined) ??
  mongoose.model<HypothesisDoc>('Hypothesis', hypothesisSchema);

export function toHypothesisDto(doc: HypothesisDoc): Hypothesis {
  return {
    id: docId(doc._id),
    incidentId: doc.incidentId,
    culprit: doc.culprit,
    summary: doc.summary,
    score: doc.score,
    rank: doc.rank,
    scoreBreakdown: {
      anomalyStrength: doc.scoreBreakdown.anomalyStrength,
      onsetOrder: doc.scoreBreakdown.onsetOrder,
      graphPosition: doc.scoreBreakdown.graphPosition,
      deployProximity: doc.scoreBreakdown.deployProximity,
      logNovelty: doc.scoreBreakdown.logNovelty,
      similarIncident: doc.scoreBreakdown.similarIncident,
    },
    evidenceIds: [...doc.evidenceIds],
    counterEvidenceIds: [...doc.counterEvidenceIds],
    criticStatus: doc.criticStatus,
    ...(doc.criticNote != null ? { criticNote: doc.criticNote } : {}),
    createdAt: toIsoRequired(doc.createdAt),
  };
}
