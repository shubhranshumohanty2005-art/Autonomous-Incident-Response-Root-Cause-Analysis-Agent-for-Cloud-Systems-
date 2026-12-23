import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';
import type { Alert } from '@opspilot/shared';
import { docId, toIso, toIsoRequired } from '../../lib/serialize.js';

const THIRTY_DAYS_SECONDS = 30 * 24 * 60 * 60;

const alertSchema = new Schema(
  {
    orgId: { type: String, required: true, default: 'org-default', maxlength: 128 },
    fingerprint: { type: String, required: true, maxlength: 256 },
    service: { type: String, required: true, maxlength: 64 },
    signal: { type: String, enum: ['metric', 'log', 'trace', 'deploy', 'synthetic'], required: true },
    severity: { type: String, enum: ['info', 'low', 'medium', 'high', 'critical'], required: true },
    category: { type: String, required: true, maxlength: 64 },
    value: { type: Number, required: true },
    threshold: { type: Number, default: undefined },
    summary: { type: String, maxlength: 500, default: undefined },
    labels: { type: Schema.Types.Mixed, default: {} },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, default: null },
    incidentId: { type: String, default: null },
  },
  {
    collection: 'alerts',
    timestamps: false,
    versionKey: false,
  },
);

alertSchema.index({ orgId: 1, fingerprint: 1, startsAt: -1 });
alertSchema.index({ orgId: 1, service: 1, startsAt: -1 });
alertSchema.index({ fingerprint: 1, startsAt: -1 });
alertSchema.index({ service: 1, startsAt: -1 });
alertSchema.index({ incidentId: 1 });
alertSchema.index({ startsAt: 1 }, { expireAfterSeconds: THIRTY_DAYS_SECONDS });

export type AlertDoc = InferSchemaType<typeof alertSchema> & { _id: Types.ObjectId };

export const AlertModel: Model<AlertDoc> =
  (mongoose.models['Alert'] as Model<AlertDoc> | undefined) ??
  mongoose.model<AlertDoc>('Alert', alertSchema);

export function toAlertDto(doc: AlertDoc): Alert {
  return {
    id: docId(doc._id),
    fingerprint: doc.fingerprint,
    service: doc.service,
    signal: doc.signal,
    severity: doc.severity,
    category: doc.category,
    value: doc.value,
    ...(doc.threshold != null ? { threshold: doc.threshold } : {}),
    ...(doc.summary != null ? { summary: doc.summary } : {}),
    labels: (doc.labels as Record<string, string>) ?? {},
    startsAt: toIsoRequired(doc.startsAt),
    endsAt: toIso(doc.endsAt),
    incidentId: doc.incidentId ?? null,
  };
}
