import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';
import type { AuditLog } from '@opspilot/shared';
import { docId, toIsoRequired } from '../../lib/serialize.js';

const APPEND_ONLY_ERROR =
  'AuditLog collection is append-only: updates and deletes are forbidden';

const auditLogSchema = new Schema(
  {
    orgId: { type: String, required: true, default: 'org-default', maxlength: 128 },
    actorId: { type: String, required: true, maxlength: 160 },
    actorRole: {
      type: String,
      enum: ['viewer', 'operator', 'responder', 'approver', 'admin', 'system'],
      required: true,
    },
    eventType: { type: String, required: true, maxlength: 120 },
    resourceType: { type: String, required: true, maxlength: 80 },
    resourceId: { type: String, required: true, maxlength: 160 },
    outcome: { type: String, enum: ['allowed', 'denied', 'succeeded', 'failed'], required: true },
    ip: { type: String, maxlength: 64, default: undefined },
    requestId: { type: String, maxlength: 128, default: undefined },
    prevHash: { type: String, required: true, default: 'GENESIS', maxlength: 128 },
    entryHash: { type: String, required: false, default: '', maxlength: 128 },
    metadata: { type: Schema.Types.Mixed, default: {} },
    createdAt: { type: Date, default: () => new Date(), immutable: true },
  },
  {
    collection: 'auditlogs',
    timestamps: false,
    versionKey: false,
  },
);

auditLogSchema.index({ orgId: 1, createdAt: 1, _id: 1 });
auditLogSchema.index({ orgId: 1, createdAt: -1 });
auditLogSchema.index({ actorId: 1, createdAt: -1 });
auditLogSchema.index({ resourceType: 1, resourceId: 1 });
auditLogSchema.index({ eventType: 1, createdAt: -1 });

// Enforce strict append-only immutability on all mutation paths
const blockedQueryOps = [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
] as const;

for (const op of blockedQueryOps) {
  auditLogSchema.pre(op, function () {
    throw new Error(`${APPEND_ONLY_ERROR} (${op})`);
  });
}

auditLogSchema.pre('deleteOne', { document: true, query: false }, function () {
  throw new Error(`${APPEND_ONLY_ERROR} (document.deleteOne)`);
});

auditLogSchema.pre('save', function () {
  if (!this.isNew) {
    throw new Error(`${APPEND_ONLY_ERROR} (save update)`);
  }
});

auditLogSchema.pre('bulkWrite', function (ops) {
  if (Array.isArray(ops)) {
    for (const op of ops) {
      if (op && typeof op === 'object' && !('insertOne' in op)) {
        throw new Error(`${APPEND_ONLY_ERROR} (bulkWrite mutation)`);
      }
    }
  }
});

export type AuditLogDoc = InferSchemaType<typeof auditLogSchema> & { _id: Types.ObjectId };

export const AuditLogModel: Model<AuditLogDoc> =
  (mongoose.models['AuditLog'] as Model<AuditLogDoc> | undefined) ??
  mongoose.model<AuditLogDoc>('AuditLog', auditLogSchema);

export function toAuditLogDto(doc: AuditLogDoc): AuditLog {
  return {
    id: docId(doc._id),
    orgId: doc.orgId ?? 'org-default',
    actorId: doc.actorId,
    actorRole: doc.actorRole,
    eventType: doc.eventType,
    resourceType: doc.resourceType,
    resourceId: doc.resourceId,
    outcome: doc.outcome,
    ...(doc.ip != null ? { ip: doc.ip } : {}),
    ...(doc.requestId != null ? { requestId: doc.requestId } : {}),
    prevHash: doc.prevHash ?? 'GENESIS',
    ...(doc.entryHash ? { entryHash: doc.entryHash } : {}),
    metadata: (doc.metadata as Record<string, unknown>) ?? {},
    createdAt: toIsoRequired(doc.createdAt),
  };
}
