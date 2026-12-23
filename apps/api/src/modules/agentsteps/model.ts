import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';
import type { AgentStep } from '@opspilot/shared';
import { docId, toIso, toIsoRequired } from '../../lib/serialize.js';

const SIXTY_DAYS_SECONDS = 60 * 24 * 60 * 60;

const agentStepSchema = new Schema(
  {
    orgId: { type: String, required: true, default: 'org-default', maxlength: 128 },
    incidentId: { type: String, required: true },
    agent: {
      type: String,
      enum: [
        'planner',
        'logs',
        'metrics',
        'traces',
        'code_change',
        'knowledge',
        'synthesizer',
        'critic',
        'postmortem',
        'chat',
      ],
      required: true,
    },
    provider: {
      type: String,
      enum: ['ollama', 'groq', 'nvidia', 'recorded', 'local'],
      required: true,
    },
    model: { type: String, required: true, maxlength: 160 },
    tool: { type: String, maxlength: 120, default: null },
    outputSummary: { type: String, required: true, maxlength: 4000 },
    tokens: { type: Number, min: 0, required: true },
    promptTokens: { type: Number, min: 0, default: undefined },
    completionTokens: { type: Number, min: 0, default: undefined },
    latencyMs: { type: Number, min: 0, required: true },
    status: {
      type: String,
      enum: ['queued', 'running', 'succeeded', 'failed', 'skipped', 'timed_out'],
      required: true,
    },
    errorMessage: { type: String, maxlength: 1000, default: undefined },
    stepIndex: { type: Number, min: 0, required: true },
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date, default: null },
  },
  {
    collection: 'agentsteps',
    timestamps: false,
    versionKey: false,
  },
);

agentStepSchema.index({ orgId: 1, incidentId: 1, stepIndex: 1 });
agentStepSchema.index({ incidentId: 1, stepIndex: 1 });
agentStepSchema.index({ agent: 1, startedAt: -1 });
agentStepSchema.index({ startedAt: 1 }, { expireAfterSeconds: SIXTY_DAYS_SECONDS });

export type AgentStepDoc = InferSchemaType<typeof agentStepSchema> & { _id: Types.ObjectId };

export const AgentStepModel: Model<AgentStepDoc> =
  (mongoose.models['AgentStep'] as Model<AgentStepDoc> | undefined) ??
  mongoose.model<AgentStepDoc>('AgentStep', agentStepSchema);

export function toAgentStepDto(doc: AgentStepDoc): AgentStep {
  return {
    id: docId(doc._id),
    incidentId: doc.incidentId,
    agent: doc.agent,
    provider: doc.provider,
    model: doc.model,
    tool: doc.tool ?? null,
    outputSummary: doc.outputSummary,
    tokens: doc.tokens,
    ...(doc.promptTokens != null ? { promptTokens: doc.promptTokens } : {}),
    ...(doc.completionTokens != null ? { completionTokens: doc.completionTokens } : {}),
    latencyMs: doc.latencyMs,
    status: doc.status,
    ...(doc.errorMessage != null ? { errorMessage: doc.errorMessage } : {}),
    stepIndex: doc.stepIndex,
    startedAt: toIsoRequired(doc.startedAt),
    finishedAt: toIso(doc.finishedAt),
  };
}
