import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';
import type { KnowledgeDoc } from '@opspilot/shared';
import { docId, toIsoRequired } from '../../lib/serialize.js';

const knowledgeDocSchema = new Schema(
  {
    orgId: { type: String, required: true, default: 'org-default', maxlength: 128 },
    title: { type: String, required: true, maxlength: 240 },
    kind: {
      type: String,
      enum: ['runbook', 'postmortem', 'architecture', 'play_notes'],
      required: true,
    },
    sourcePath: { type: String, required: true, maxlength: 500 },
    services: { type: [String], default: [] },
    tags: { type: [String], default: [] },
    chunkCount: { type: Number, min: 0, required: true },
    checksum: { type: String, required: true, minlength: 8, maxlength: 128 },
    indexedAt: { type: Date, required: true, default: () => new Date() },
  },
  {
    collection: 'knowledgedocs',
    timestamps: false,
    versionKey: false,
  },
);

knowledgeDocSchema.index({ orgId: 1, kind: 1, services: 1 });
knowledgeDocSchema.index({ kind: 1, services: 1 });
knowledgeDocSchema.index({ sourcePath: 1 }, { unique: true });

export type KnowledgeDocRecord = InferSchemaType<typeof knowledgeDocSchema> & {
  _id: Types.ObjectId;
};

export const KnowledgeDocModel: Model<KnowledgeDocRecord> =
  (mongoose.models['KnowledgeDoc'] as Model<KnowledgeDocRecord> | undefined) ??
  mongoose.model<KnowledgeDocRecord>('KnowledgeDoc', knowledgeDocSchema);

export function toKnowledgeDocDto(doc: KnowledgeDocRecord): KnowledgeDoc {
  return {
    id: docId(doc._id),
    title: doc.title,
    kind: doc.kind,
    sourcePath: doc.sourcePath,
    services: [...doc.services],
    tags: [...doc.tags],
    chunkCount: doc.chunkCount,
    checksum: doc.checksum,
    indexedAt: toIsoRequired(doc.indexedAt),
  };
}
