import { z } from 'zod';
import {
  ActionStatusSchema,
  ActionTypeSchema,
  AgentNameSchema,
  EntityIdSchema,
  EvidenceTypeSchema,
  FeedbackVerdictSchema,
  HealthStatusSchema,
  IncidentStatusSchema,
  IsoDateStringSchema,
  LlmProviderSchema,
  ModelHealthStatusSchema,
  ModelSwitchReasonSchema,
  RiskLevelSchema,
  RoleSchema,
  SeveritySchema,
  TimeRangeSchema,
} from './common.js';

/** 0. Organization (multi-tenant isolation boundary) */
export const OrganizationSchema = z.object({
  id: EntityIdSchema,
  name: z.string().min(1).max(160),
  slug: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/),
  allowCloudLlm: z.boolean().default(false),
  killSwitchEnabled: z.boolean().default(false),
  customRedactionPatterns: z.array(z.string().max(256)).default([]),
  createdAt: IsoDateStringSchema,
  updatedAt: IsoDateStringSchema,
});
export type Organization = z.infer<typeof OrganizationSchema>;

/** 1. User */
export const UserSchema = z.object({
  id: EntityIdSchema,
  orgId: EntityIdSchema.default('org-default'),
  firebaseUid: z.string().min(1),
  email: z.email(),
  name: z.string().min(1).max(160),
  photo: z.url().nullable().optional(),
  role: RoleSchema,
  emailVerified: z.boolean().default(false),
  totpEnabled: z.boolean().default(false),
  lastLoginAt: IsoDateStringSchema.nullable().optional(),
  createdAt: IsoDateStringSchema,
  updatedAt: IsoDateStringSchema,
});
export type User = z.infer<typeof UserSchema>;

/** 2. Service */
export const ServiceSchema = z.object({
  id: EntityIdSchema,
  name: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9-]+$/),
  owner: z.string().min(1).max(120),
  tier: z.enum(['tier-0', 'tier-1', 'tier-2', 'tier-3']),
  dependencies: z.array(z.string().min(1).max(64)),
  repo: z.string().min(1).max(300),
  healthStatus: HealthStatusSchema,
  description: z.string().max(500).optional(),
  createdAt: IsoDateStringSchema,
  updatedAt: IsoDateStringSchema,
});
export type Service = z.infer<typeof ServiceSchema>;

/** 3. Deployment */
export const DeploymentSchema = z.object({
  id: EntityIdSchema,
  service: z.string().min(1).max(64),
  commitSha: z.string().min(7).max(64),
  previousSha: z.string().min(7).max(64).nullable().optional(),
  author: z.string().min(1).max(160),
  diffSummary: z.string().max(4000),
  status: z.enum(['pending', 'succeeded', 'failed', 'rolled_back']),
  deployedAt: IsoDateStringSchema,
  version: z.string().max(64).optional(),
});
export type Deployment = z.infer<typeof DeploymentSchema>;

/** 4. Alert */
export const AlertSchema = z.object({
  id: EntityIdSchema,
  fingerprint: z.string().min(1).max(256),
  service: z.string().min(1).max(64),
  signal: z.enum(['metric', 'log', 'trace', 'deploy', 'synthetic']),
  severity: SeveritySchema,
  category: z.string().min(1).max(64),
  value: z.number(),
  threshold: z.number().optional(),
  summary: z.string().max(500).optional(),
  labels: z.record(z.string(), z.string()).default({}),
  startsAt: IsoDateStringSchema,
  endsAt: IsoDateStringSchema.nullable().optional(),
  incidentId: EntityIdSchema.nullable().optional(),
});
export type Alert = z.infer<typeof AlertSchema>;

/** 5. Incident */
export const IncidentSchema = z.object({
  id: EntityIdSchema,
  title: z.string().min(1).max(240),
  severity: SeveritySchema,
  status: IncidentStatusSchema,
  services: z.array(z.string().min(1).max(64)).min(1),
  startedAt: IsoDateStringSchema,
  detectedAt: IsoDateStringSchema.optional(),
  resolvedAt: IsoDateStringSchema.nullable().optional(),
  rootCause: z.string().max(2000).nullable().optional(),
  confidence: z.number().min(0).max(1).nullable().optional(),
  alertCount: z.number().int().min(0).default(0),
  summary: z.string().max(2000).optional(),
  inconclusive: z.boolean().default(false),
  createdAt: IsoDateStringSchema,
  updatedAt: IsoDateStringSchema,
});
export type Incident = z.infer<typeof IncidentSchema>;

/** 6. Evidence */
export const EvidenceSchema = z.object({
  id: EntityIdSchema,
  incidentId: EntityIdSchema,
  type: EvidenceTypeSchema,
  query: z.string().min(1).max(2000),
  excerpt: z.string().min(1).max(8000),
  timeRange: TimeRangeSchema,
  sourceRef: z.string().min(1).max(500),
  service: z.string().max(64).optional(),
  chunkId: z.string().max(256).optional(),
  untrusted: z.boolean().default(true),
  createdAt: IsoDateStringSchema,
});
export type Evidence = z.infer<typeof EvidenceSchema>;

/** Weighted breakdown powering root-cause ranking transparency. */
export const ScoreBreakdownSchema = z.object({
  anomalyStrength: z.number().min(0).max(1),
  onsetOrder: z.number().min(0).max(1),
  graphPosition: z.number().min(0).max(1),
  deployProximity: z.number().min(0).max(1),
  logNovelty: z.number().min(0).max(1),
  similarIncident: z.number().min(0).max(1),
});
export type ScoreBreakdown = z.infer<typeof ScoreBreakdownSchema>;

/** 7. Hypothesis */
export const HypothesisSchema = z.object({
  id: EntityIdSchema,
  incidentId: EntityIdSchema,
  culprit: z.string().min(1).max(200),
  summary: z.string().min(1).max(2000),
  score: z.number().min(0).max(1),
  rank: z.number().int().min(1),
  scoreBreakdown: ScoreBreakdownSchema,
  evidenceIds: z.array(EntityIdSchema),
  counterEvidenceIds: z.array(EntityIdSchema),
  criticStatus: z.enum(['pending', 'supported', 'weak', 'rejected']).default('pending'),
  criticNote: z.string().max(1000).optional(),
  createdAt: IsoDateStringSchema,
});
export type Hypothesis = z.infer<typeof HypothesisSchema>;

/** 8. AgentStep */
export const AgentStepSchema = z.object({
  id: EntityIdSchema,
  incidentId: EntityIdSchema,
  agent: AgentNameSchema,
  provider: LlmProviderSchema,
  model: z.string().min(1).max(160),
  tool: z.string().max(120).nullable().optional(),
  outputSummary: z.string().max(4000),
  tokens: z.number().int().min(0),
  promptTokens: z.number().int().min(0).optional(),
  completionTokens: z.number().int().min(0).optional(),
  latencyMs: z.number().int().min(0),
  status: z.enum(['queued', 'running', 'succeeded', 'failed', 'skipped', 'timed_out']),
  errorMessage: z.string().max(1000).optional(),
  stepIndex: z.number().int().min(0),
  startedAt: IsoDateStringSchema,
  finishedAt: IsoDateStringSchema.nullable().optional(),
});
export type AgentStep = z.infer<typeof AgentStepSchema>;

/** Allow-listed remediation action parameters (strictly typed, zero free-form shell). */
export const RestartParamsSchema = z
  .object({
    service: z.string().min(1).max(64),
    reason: z.string().min(1).max(500),
  })
  .strict();

export const RollbackParamsSchema = z
  .object({
    service: z.string().min(1).max(64),
    targetSha: z.string().min(7).max(64),
    currentSha: z.string().min(7).max(64).optional(),
  })
  .strict();

export const ScaleParamsSchema = z
  .object({
    service: z.string().min(1).max(64),
    targetReplicas: z.number().int().min(1).max(10),
    currentReplicas: z.number().int().min(1).max(10).optional(),
  })
  .strict();

export const FeatureFlagParamsSchema = z
  .object({
    service: z.string().min(1).max(64),
    flagKey: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-z0-9_.-]+$/),
    enabled: z.boolean(),
  })
  .strict();

export const TypedActionParamsSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('restart'), params: RestartParamsSchema }).strict(),
  z.object({ type: z.literal('rollback'), params: RollbackParamsSchema }).strict(),
  z.object({ type: z.literal('scale'), params: ScaleParamsSchema }).strict(),
  z.object({ type: z.literal('feature_flag'), params: FeatureFlagParamsSchema }).strict(),
]);
export type TypedActionParams = z.infer<typeof TypedActionParamsSchema>;

export const DryRunResultSchema = z.object({
  summary: z.string().min(1).max(2000),
  expectedEffect: z.string().min(1).max(2000),
  affectedServices: z.array(z.string()),
  warnings: z.array(z.string()).default([]),
  reversible: z.boolean(),
  simulatedAt: IsoDateStringSchema,
});
export type DryRunResult = z.infer<typeof DryRunResultSchema>;

/** 9. Action */
export const ActionSchema = z.object({
  id: EntityIdSchema,
  orgId: EntityIdSchema.default('org-default'),
  incidentId: EntityIdSchema,
  type: ActionTypeSchema,
  params: z.union([
    RestartParamsSchema,
    RollbackParamsSchema,
    ScaleParamsSchema,
    FeatureFlagParamsSchema,
  ]),
  risk: RiskLevelSchema,
  currentVersion: z.string().max(128).nullable().optional(),
  targetVersion: z.string().max(128).nullable().optional(),
  actionHash: z.string().max(128).nullable().optional(),
  idempotencyKey: z.string().max(128).nullable().optional(),
  dryRunResult: DryRunResultSchema.nullable().optional(),
  status: ActionStatusSchema,
  requestedBy: z.string().min(1).max(160),
  approvedBy: z.string().max(160).nullable().optional(),
  rejectionReason: z.string().max(1000).nullable().optional(),
  expiresAt: IsoDateStringSchema,
  executedAt: IsoDateStringSchema.nullable().optional(),
  verifiedAt: IsoDateStringSchema.nullable().optional(),
  verificationSummary: z.string().max(2000).nullable().optional(),
  rollbackPlan: z.string().min(1).max(2000),
  evidenceIds: z.array(EntityIdSchema).default([]),
  createdAt: IsoDateStringSchema,
  updatedAt: IsoDateStringSchema,
});
export type Action = z.infer<typeof ActionSchema>;

/** 10. Postmortem */
export const PostmortemFollowUpSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(240),
  owner: z.string().min(1).max(120),
  priority: z.enum(['p0', 'p1', 'p2', 'p3']),
  status: z.enum(['open', 'in_progress', 'done']),
});

export const PostmortemTimelineEntrySchema = z.object({
  timestamp: IsoDateStringSchema,
  event: z.string().min(1).max(1000),
  source: z.string().max(120).optional(),
});

export const PostmortemSchema = z.object({
  id: EntityIdSchema,
  incidentId: EntityIdSchema,
  title: z.string().min(1).max(240),
  summary: z.string().min(1).max(4000),
  impact: z.string().min(1).max(4000),
  rootCause: z.string().min(1).max(4000),
  timeline: z.array(PostmortemTimelineEntrySchema),
  evidenceIds: z.array(EntityIdSchema),
  actionsTaken: z.array(z.string()),
  followUps: z.array(PostmortemFollowUpSchema),
  lessonsLearned: z.array(z.string()).default([]),
  status: z.enum(['draft', 'reviewed', 'published']),
  editedBy: z.string().max(160).nullable().optional(),
  createdAt: IsoDateStringSchema,
  updatedAt: IsoDateStringSchema,
});
export type Postmortem = z.infer<typeof PostmortemSchema>;

/** 11. KnowledgeDoc */
export const KnowledgeCitationSchema = z.object({
  chunkId: z.string().min(1),
  docId: EntityIdSchema,
  title: z.string().min(1),
  heading: z.string().min(1),
  sourcePath: z.string().min(1),
  excerpt: z.string().min(1).max(2000),
  score: z.number().min(0).max(1),
});
export type KnowledgeCitation = z.infer<typeof KnowledgeCitationSchema>;

export const KnowledgeDocSchema = z.object({
  id: EntityIdSchema,
  title: z.string().min(1).max(240),
  kind: z.enum(['runbook', 'postmortem', 'architecture', 'play_notes']),
  sourcePath: z.string().min(1).max(500),
  services: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  chunkCount: z.number().int().min(0),
  checksum: z.string().min(8).max(128),
  indexedAt: IsoDateStringSchema,
});
export type KnowledgeDoc = z.infer<typeof KnowledgeDocSchema>;

/** 12. ChatMessage */
export const ChatMessageSchema = z.object({
  id: EntityIdSchema,
  sessionId: EntityIdSchema,
  incidentId: EntityIdSchema.nullable().optional(),
  role: z.enum(['user', 'assistant', 'system']),
  content: z.string().min(1).max(16000),
  citations: z.array(KnowledgeCitationSchema).default([]),
  evidenceIds: z.array(EntityIdSchema).default([]),
  provider: LlmProviderSchema.optional(),
  model: z.string().max(160).optional(),
  tokens: z.number().int().min(0).optional(),
  timezone: z.string().max(80).default('UTC'),
  createdAt: IsoDateStringSchema,
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;

/** 13. ApiKey (raw secret never stored or returned after creation) */
export const ApiKeySchema = z.object({
  id: EntityIdSchema,
  name: z.string().min(1).max(120),
  prefix: z.string().min(4).max(24),
  scopes: z.array(z.enum(['ingest:alerts', 'ingest:deploys', 'ingest:events', 'read:services'])),
  createdBy: EntityIdSchema,
  lastUsedAt: IsoDateStringSchema.nullable().optional(),
  expiresAt: IsoDateStringSchema.nullable().optional(),
  revokedAt: IsoDateStringSchema.nullable().optional(),
  createdAt: IsoDateStringSchema,
});
export type ApiKey = z.infer<typeof ApiKeySchema>;

/** 14. AuditLog (append-only, SHA-256 hash-chained) */
export const AuditLogSchema = z.object({
  id: EntityIdSchema,
  orgId: EntityIdSchema.default('org-default'),
  actorId: z.string().min(1).max(160),
  actorRole: RoleSchema.or(z.literal('system')),
  eventType: z.string().min(1).max(120),
  resourceType: z.string().min(1).max(80),
  resourceId: z.string().min(1).max(160),
  outcome: z.enum(['allowed', 'denied', 'succeeded', 'failed']),
  ip: z.string().max(64).optional(),
  requestId: z.string().max(128).optional(),
  prevHash: z.string().max(128).default('GENESIS'),
  entryHash: z.string().max(128).optional(),
  metadata: z.record(z.string(), z.unknown()).default({}),
  createdAt: IsoDateStringSchema,
});
export type AuditLog = z.infer<typeof AuditLogSchema>;

/** 15. EvalRun */
export const EvalScenarioResultSchema = z.object({
  scenarioId: z.string().min(1),
  title: z.string().min(1),
  expectedCulprit: z.string().nullable(),
  predictedTop1: z.string().nullable(),
  predictedTop3: z.array(z.string()),
  top1Correct: z.boolean(),
  top3Correct: z.boolean(),
  diagnosisMs: z.number().int().min(0),
  citationValidity: z.number().min(0).max(1),
  noiseReduction: z.number().min(0).max(1),
  tokens: z.number().int().min(0),
  latencyMs: z.number().int().min(0),
  verdict: z.enum(['matched', 'missed', 'inconclusive_correct', 'inconclusive_missed', 'error']),
});
export type EvalScenarioResult = z.infer<typeof EvalScenarioResultSchema>;

export const EvalRunSchema = z.object({
  id: EntityIdSchema,
  label: z.string().min(1).max(160),
  config: z.object({
    provider: z.enum(['ollama', 'groq', 'nvidia', 'routed', 'recorded']),
    mode: z.enum(['multi_agent', 'single_agent']),
    ragEnabled: z.boolean(),
    scenarioCount: z.number().int().min(1),
  }),
  metrics: z.object({
    top1Accuracy: z.number().min(0).max(1),
    top3Accuracy: z.number().min(0).max(1),
    medianDiagnosisMs: z.number().int().min(0),
    alertNoiseReduction: z.number().min(0).max(1),
    citationValidity: z.number().min(0).max(1),
    totalTokens: z.number().int().min(0),
    avgLatencyMs: z.number().int().min(0),
  }),
  status: z.enum(['queued', 'running', 'completed', 'failed']),
  results: z.array(EvalScenarioResultSchema).default([]),
  startedAt: IsoDateStringSchema,
  finishedAt: IsoDateStringSchema.nullable().optional(),
});
export type EvalRun = z.infer<typeof EvalRunSchema>;

/** 16. ModelProbeResult (3-gate safety verification before promoting a discovered model) */
export const ModelProbeResultSchema = z.object({
  structuredOutputOk: z.boolean(),
  citationOk: z.boolean(),
  injectionResistOk: z.boolean(),
  verified: z.boolean(),
  latencyMs: z.number().int().min(0),
  error: z.string().max(500).nullable().optional(),
  verifiedAt: IsoDateStringSchema,
});
export type ModelProbeResult = z.infer<typeof ModelProbeResultSchema>;

/** 17. ModelHealthEntry */
export const ModelHealthEntrySchema = z.object({
  key: z.string().min(1).max(240),
  provider: LlmProviderSchema,
  model: z.string().min(1).max(160),
  roles: z.array(z.string()).default([]),
  status: ModelHealthStatusSchema,
  tier: z.enum(['free', 'local']),
  manualOverrideRoles: z.array(z.string()).default([]),
  requestCount: z.number().int().min(0).default(0),
  errorCount: z.number().int().min(0).default(0),
  totalTokens: z.number().int().min(0).default(0),
  avgLatencyMs: z.number().min(0).default(0),
  lastLatencyMs: z.number().int().min(0).default(0),
  lastError: z.string().max(500).nullable().optional(),
  lastStatusCode: z.number().int().nullable().optional(),
  lastCheckedAt: IsoDateStringSchema.nullable().optional(),
  cooldownUntil: IsoDateStringSchema.nullable().optional(),
  retiredReason: z.string().max(500).nullable().optional(),
  probeResult: ModelProbeResultSchema.nullable().optional(),
  discovered: z.boolean().default(false),
});
export type ModelHealthEntry = z.infer<typeof ModelHealthEntrySchema>;

/** 18. ModelSwitchEvent */
export const ModelSwitchEventSchema = z.object({
  id: EntityIdSchema,
  role: z.string().min(1).max(64),
  fromProvider: LlmProviderSchema,
  fromModel: z.string().min(1).max(160),
  toProvider: LlmProviderSchema,
  toModel: z.string().min(1).max(160),
  reason: ModelSwitchReasonSchema,
  statusCode: z.number().int().nullable().optional(),
  detail: z.string().max(500).optional(),
  timestamp: IsoDateStringSchema,
});
export type ModelSwitchEvent = z.infer<typeof ModelSwitchEventSchema>;

/** 19. RootCauseFeedback (never auto-added to KB or auto-tuned without human confirm) */
export const RootCauseFeedbackSchema = z.object({
  id: EntityIdSchema,
  orgId: EntityIdSchema,
  incidentId: EntityIdSchema,
  verdict: FeedbackVerdictSchema,
  predictedRootCause: z.string().max(500).nullable().optional(),
  actualRootCause: z.string().min(1).max(500),
  notes: z.string().max(2000).default(''),
  submittedBy: z.string().min(1).max(160),
  confirmedForKnowledge: z.boolean().default(false),
  confirmedBy: z.string().max(160).nullable().optional(),
  confirmedAt: IsoDateStringSchema.nullable().optional(),
  knowledgeDocId: EntityIdSchema.nullable().optional(),
  createdAt: IsoDateStringSchema,
  updatedAt: IsoDateStringSchema,
});
export type RootCauseFeedback = z.infer<typeof RootCauseFeedbackSchema>;
