import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';
import type { EvalRun } from '@opspilot/shared';
import { docId, toIso, toIsoRequired } from '../../lib/serialize.js';

const evalScenarioResultSchema = new Schema(
  {
    scenarioId: { type: String, required: true },
    title: { type: String, required: true },
    expectedCulprit: { type: String, default: null },
    predictedTop1: { type: String, default: null },
    predictedTop3: { type: [String], default: [] },
    top1Correct: { type: Boolean, required: true },
    top3Correct: { type: Boolean, required: true },
    diagnosisMs: { type: Number, min: 0, required: true },
    citationValidity: { type: Number, min: 0, max: 1, required: true },
    noiseReduction: { type: Number, min: 0, max: 1, required: true },
    tokens: { type: Number, min: 0, required: true },
    latencyMs: { type: Number, min: 0, required: true },
    verdict: {
      type: String,
      enum: ['matched', 'missed', 'inconclusive_correct', 'inconclusive_missed', 'error'],
      required: true,
    },
  },
  { _id: false },
);

const evalRunSchema = new Schema(
  {
    orgId: { type: String, required: true, default: 'org-default', maxlength: 128 },
    label: { type: String, required: true, maxlength: 160 },
    config: {
      provider: {
        type: String,
        enum: ['ollama', 'groq', 'nvidia', 'routed', 'recorded'],
        required: true,
      },
      mode: { type: String, enum: ['multi_agent', 'single_agent'], required: true },
      ragEnabled: { type: Boolean, required: true },
      scenarioCount: { type: Number, min: 1, required: true },
    },
    metrics: {
      top1Accuracy: { type: Number, min: 0, max: 1, required: true },
      top3Accuracy: { type: Number, min: 0, max: 1, required: true },
      medianDiagnosisMs: { type: Number, min: 0, required: true },
      alertNoiseReduction: { type: Number, min: 0, max: 1, required: true },
      citationValidity: { type: Number, min: 0, max: 1, required: true },
      totalTokens: { type: Number, min: 0, required: true },
      avgLatencyMs: { type: Number, min: 0, required: true },
    },
    status: {
      type: String,
      enum: ['queued', 'running', 'completed', 'failed'],
      required: true,
      default: 'queued',
    },
    results: { type: [evalScenarioResultSchema], default: [] },
    startedAt: { type: Date, required: true, default: () => new Date() },
    finishedAt: { type: Date, default: null },
  },
  {
    collection: 'evalruns',
    timestamps: false,
    versionKey: false,
  },
);

evalRunSchema.index({ orgId: 1, status: 1, startedAt: -1 });
evalRunSchema.index({ status: 1, startedAt: -1 });

export type EvalRunDoc = InferSchemaType<typeof evalRunSchema> & { _id: Types.ObjectId };

export const EvalRunModel: Model<EvalRunDoc> =
  (mongoose.models['EvalRun'] as Model<EvalRunDoc> | undefined) ??
  mongoose.model<EvalRunDoc>('EvalRun', evalRunSchema);

export function toEvalRunDto(doc: EvalRunDoc): EvalRun {
  const config = doc.config!;
  const metrics = doc.metrics!;
  return {
    id: docId(doc._id),
    label: doc.label,
    config: {
      provider: config.provider,
      mode: config.mode,
      ragEnabled: config.ragEnabled,
      scenarioCount: config.scenarioCount,
    },
    metrics: {
      top1Accuracy: metrics.top1Accuracy,
      top3Accuracy: metrics.top3Accuracy,
      medianDiagnosisMs: metrics.medianDiagnosisMs,
      alertNoiseReduction: metrics.alertNoiseReduction,
      citationValidity: metrics.citationValidity,
      totalTokens: metrics.totalTokens,
      avgLatencyMs: metrics.avgLatencyMs,
    },
    status: doc.status,
    results: doc.results.map((r) => ({
      scenarioId: r.scenarioId,
      title: r.title,
      expectedCulprit: r.expectedCulprit ?? null,
      predictedTop1: r.predictedTop1 ?? null,
      predictedTop3: [...r.predictedTop3],
      top1Correct: r.top1Correct,
      top3Correct: r.top3Correct,
      diagnosisMs: r.diagnosisMs,
      citationValidity: r.citationValidity,
      noiseReduction: r.noiseReduction,
      tokens: r.tokens,
      latencyMs: r.latencyMs,
      verdict: r.verdict,
    })),
    startedAt: toIsoRequired(doc.startedAt),
    finishedAt: toIso(doc.finishedAt),
  };
}
