import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';
import type { Postmortem } from '@opspilot/shared';
import { docId, toIsoRequired } from '../../lib/serialize.js';

const followUpSchema = new Schema(
  {
    id: { type: String, required: true },
    title: { type: String, required: true, maxlength: 240 },
    owner: { type: String, required: true, maxlength: 120 },
    priority: { type: String, enum: ['p0', 'p1', 'p2', 'p3'], required: true },
    status: { type: String, enum: ['open', 'in_progress', 'done'], required: true },
  },
  { _id: false },
);

const timelineEntrySchema = new Schema(
  {
    timestamp: { type: Date, required: true },
    event: { type: String, required: true, maxlength: 1000 },
    source: { type: String, maxlength: 120, default: undefined },
  },
  { _id: false },
);

const postmortemSchema = new Schema(
  {
    orgId: { type: String, required: true, default: 'org-default', maxlength: 128 },
    incidentId: { type: String, required: true },
    title: { type: String, required: true, maxlength: 240 },
    summary: { type: String, required: true, maxlength: 4000 },
    impact: { type: String, required: true, maxlength: 4000 },
    rootCause: { type: String, required: true, maxlength: 4000 },
    timeline: { type: [timelineEntrySchema], default: [] },
    evidenceIds: { type: [String], default: [] },
    actionsTaken: { type: [String], default: [] },
    followUps: { type: [followUpSchema], default: [] },
    lessonsLearned: { type: [String], default: [] },
    status: { type: String, enum: ['draft', 'reviewed', 'published'], default: 'draft' },
    editedBy: { type: String, maxlength: 160, default: null },
  },
  {
    collection: 'postmortems',
    timestamps: true,
    versionKey: false,
  },
);

postmortemSchema.index({ orgId: 1, status: 1, updatedAt: -1 });
postmortemSchema.index({ status: 1, updatedAt: -1 });
postmortemSchema.index({ incidentId: 1 }, { unique: true });

export type PostmortemDoc = InferSchemaType<typeof postmortemSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export const PostmortemModel: Model<PostmortemDoc> =
  (mongoose.models['Postmortem'] as Model<PostmortemDoc> | undefined) ??
  mongoose.model<PostmortemDoc>('Postmortem', postmortemSchema);

export function toPostmortemDto(doc: PostmortemDoc): Postmortem {
  return {
    id: docId(doc._id),
    incidentId: doc.incidentId,
    title: doc.title,
    summary: doc.summary,
    impact: doc.impact,
    rootCause: doc.rootCause,
    timeline: doc.timeline.map((entry) => ({
      timestamp: toIsoRequired(entry.timestamp),
      event: entry.event,
      ...(entry.source != null ? { source: entry.source } : {}),
    })),
    evidenceIds: [...doc.evidenceIds],
    actionsTaken: [...doc.actionsTaken],
    followUps: doc.followUps.map((f) => ({
      id: f.id,
      title: f.title,
      owner: f.owner,
      priority: f.priority,
      status: f.status,
    })),
    lessonsLearned: [...doc.lessonsLearned],
    status: doc.status,
    editedBy: doc.editedBy ?? null,
    createdAt: toIsoRequired(doc.createdAt),
    updatedAt: toIsoRequired(doc.updatedAt),
  };
}
