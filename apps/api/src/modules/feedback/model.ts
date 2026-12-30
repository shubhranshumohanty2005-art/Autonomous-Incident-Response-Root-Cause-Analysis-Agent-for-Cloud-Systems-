import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';
import type { RootCauseFeedback } from '@opspilot/shared';
import { docId, toIso, toIsoRequired } from '../../lib/serialize.js';

const rootCauseFeedbackSchema = new Schema(
  {
    orgId: { type: String, required: true, maxlength: 128 },
    incidentId: { type: String, required: true, maxlength: 128 },
    verdict: {
      type: String,
      enum: ['correct', 'wrong'],
      required: true,
    },
    predictedRootCause: { type: String, maxlength: 500, default: null },
    actualRootCause: { type: String, required: true, maxlength: 500 },
    notes: { type: String, maxlength: 2000, default: '' },
    submittedBy: { type: String, required: true, maxlength: 160 },
    confirmedForKnowledge: { type: Boolean, required: true, default: false },
    confirmedBy: { type: String, maxlength: 160, default: null },
    confirmedAt: { type: Date, default: null },
    knowledgeDocId: { type: String, maxlength: 128, default: null },
  },
  {
    collection: 'rootcausefeedbacks',
    timestamps: true,
    versionKey: false,
  },
);

rootCauseFeedbackSchema.index({ orgId: 1, incidentId: 1, createdAt: -1 });

export type RootCauseFeedbackDoc = InferSchemaType<typeof rootCauseFeedbackSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export const RootCauseFeedbackModel: Model<RootCauseFeedbackDoc> =
  (mongoose.models['RootCauseFeedback'] as Model<RootCauseFeedbackDoc> | undefined) ??
  mongoose.model<RootCauseFeedbackDoc>('RootCauseFeedback', rootCauseFeedbackSchema);

export function toRootCauseFeedbackDto(doc: RootCauseFeedbackDoc): RootCauseFeedback {
  return {
    id: docId(doc._id),
    orgId: doc.orgId,
    incidentId: doc.incidentId,
    verdict: doc.verdict,
    predictedRootCause: doc.predictedRootCause ?? null,
    actualRootCause: doc.actualRootCause,
    notes: doc.notes ?? '',
    submittedBy: doc.submittedBy,
    confirmedForKnowledge: Boolean(doc.confirmedForKnowledge),
    confirmedBy: doc.confirmedBy ?? null,
    confirmedAt: toIso(doc.confirmedAt),
    knowledgeDocId: doc.knowledgeDocId ?? null,
    createdAt: toIsoRequired(doc.createdAt),
    updatedAt: toIsoRequired(doc.updatedAt),
  };
}
