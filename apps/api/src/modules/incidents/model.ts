import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';
import type { Incident } from '@opspilot/shared';
import { docId, toIso, toIsoRequired } from '../../lib/serialize.js';

const incidentSchema = new Schema(
  {
    orgId: { type: String, required: true, default: 'org-default', maxlength: 128 },
    title: { type: String, required: true, maxlength: 240 },
    severity: { type: String, enum: ['info', 'low', 'medium', 'high', 'critical'], required: true },
    status: {
      type: String,
      enum: ['open', 'investigating', 'awaiting_approval', 'mitigating', 'mitigated', 'resolved', 'inconclusive'],
      required: true,
      default: 'open',
    },
    services: { type: [String], required: true, validate: (v: string[]) => v.length >= 1 },
    startedAt: { type: Date, required: true },
    detectedAt: { type: Date, default: undefined },
    resolvedAt: { type: Date, default: null },
    rootCause: { type: String, maxlength: 2000, default: null },
    confidence: { type: Number, min: 0, max: 1, default: null },
    alertCount: { type: Number, min: 0, default: 0 },
    summary: { type: String, maxlength: 2000, default: undefined },
    inconclusive: { type: Boolean, default: false },
  },
  {
    collection: 'incidents',
    timestamps: true,
    versionKey: false,
  },
);

incidentSchema.index({ orgId: 1, status: 1, severity: 1, startedAt: -1 });
incidentSchema.index({ orgId: 1, services: 1, startedAt: -1 });
incidentSchema.index({ status: 1, severity: 1, startedAt: -1 });
incidentSchema.index({ services: 1, startedAt: -1 });

export type IncidentDoc = InferSchemaType<typeof incidentSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export const IncidentModel: Model<IncidentDoc> =
  (mongoose.models['Incident'] as Model<IncidentDoc> | undefined) ??
  mongoose.model<IncidentDoc>('Incident', incidentSchema);

export function toIncidentDto(doc: IncidentDoc): Incident {
  return {
    id: docId(doc._id),
    title: doc.title,
    severity: doc.severity,
    status: doc.status,
    services: [...doc.services],
    startedAt: toIsoRequired(doc.startedAt),
    ...(doc.detectedAt ? { detectedAt: toIsoRequired(doc.detectedAt) } : {}),
    resolvedAt: toIso(doc.resolvedAt),
    rootCause: doc.rootCause ?? null,
    confidence: doc.confidence ?? null,
    alertCount: doc.alertCount ?? 0,
    ...(doc.summary != null ? { summary: doc.summary } : {}),
    inconclusive: Boolean(doc.inconclusive),
    createdAt: toIsoRequired(doc.createdAt),
    updatedAt: toIsoRequired(doc.updatedAt),
  };
}
