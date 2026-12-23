import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';
import type { ChatMessage } from '@opspilot/shared';
import { docId, toIsoRequired } from '../../lib/serialize.js';

const NINETY_DAYS_SECONDS = 90 * 24 * 60 * 60;

const citationSchema = new Schema(
  {
    chunkId: { type: String, required: true },
    docId: { type: String, required: true },
    title: { type: String, required: true },
    heading: { type: String, required: true },
    sourcePath: { type: String, required: true },
    excerpt: { type: String, required: true, maxlength: 2000 },
    score: { type: Number, min: 0, max: 1, required: true },
  },
  { _id: false },
);

const chatMessageSchema = new Schema(
  {
    orgId: { type: String, required: true, default: 'org-default', maxlength: 128 },
    sessionId: { type: String, required: true },
    incidentId: { type: String, default: null },
    role: { type: String, enum: ['user', 'assistant', 'system'], required: true },
    content: { type: String, required: true, maxlength: 16000 },
    citations: { type: [citationSchema], default: [] },
    evidenceIds: { type: [String], default: [] },
    provider: {
      type: String,
      enum: ['ollama', 'groq', 'nvidia', 'recorded', 'local'],
      default: undefined,
    },
    model: { type: String, maxlength: 160, default: undefined },
    tokens: { type: Number, min: 0, default: undefined },
    timezone: { type: String, maxlength: 80, default: 'UTC' },
    createdAt: { type: Date, default: () => new Date() },
  },
  {
    collection: 'chatmessages',
    timestamps: false,
    versionKey: false,
  },
);

chatMessageSchema.index({ orgId: 1, sessionId: 1, createdAt: 1 });
chatMessageSchema.index({ sessionId: 1, createdAt: 1 });
chatMessageSchema.index({ incidentId: 1, createdAt: 1 });
chatMessageSchema.index({ createdAt: 1 }, { expireAfterSeconds: NINETY_DAYS_SECONDS });

export type ChatMessageDoc = InferSchemaType<typeof chatMessageSchema> & { _id: Types.ObjectId };

export const ChatMessageModel: Model<ChatMessageDoc> =
  (mongoose.models['ChatMessage'] as Model<ChatMessageDoc> | undefined) ??
  mongoose.model<ChatMessageDoc>('ChatMessage', chatMessageSchema);

export function toChatMessageDto(doc: ChatMessageDoc): ChatMessage {
  return {
    id: docId(doc._id),
    sessionId: doc.sessionId,
    incidentId: doc.incidentId ?? null,
    role: doc.role,
    content: doc.content,
    citations: doc.citations.map((c) => ({
      chunkId: c.chunkId,
      docId: c.docId,
      title: c.title,
      heading: c.heading,
      sourcePath: c.sourcePath,
      excerpt: c.excerpt,
      score: c.score,
    })),
    evidenceIds: [...doc.evidenceIds],
    ...(doc.provider != null ? { provider: doc.provider } : {}),
    ...(doc.model != null ? { model: doc.model } : {}),
    ...(doc.tokens != null ? { tokens: doc.tokens } : {}),
    timezone: doc.timezone ?? 'UTC',
    createdAt: toIsoRequired(doc.createdAt),
  };
}
