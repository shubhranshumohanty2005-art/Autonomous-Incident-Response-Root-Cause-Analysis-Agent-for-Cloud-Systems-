import { z } from 'zod';
import {
  ActionStatusSchema,
  EntityIdSchema,
  FeedbackVerdictSchema,
  HealthStatusSchema,
  IncidentStatusSchema,
  IsoDateStringSchema,
  LlmProviderSchema,
  PaginationQuerySchema,
  RiskLevelSchema,
  RoleSchema,
  SeveritySchema,
} from './common.js';
import {
  ActionSchema,
  AgentStepSchema,
  ApiKeySchema,
  ChatMessageSchema,
  DeploymentSchema,
  DryRunResultSchema,
  EvalRunSchema,
  EvidenceSchema,
  HypothesisSchema,
  IncidentSchema,
  KnowledgeCitationSchema,
  ModelHealthEntrySchema,
  ModelProbeResultSchema,
  ModelSwitchEventSchema,
  PostmortemFollowUpSchema,
  PostmortemSchema,
  RootCauseFeedbackSchema,
  ServiceSchema,
  TypedActionParamsSchema,
  UserSchema,
} from './entities.js';

// ---- Auth & Email OTP / TOTP ----
export const CreateSessionRequestSchema = z.object({
  idToken: z.string().min(20),
});
export const CreateSessionResponseSchema = z.object({
  status: z.enum(['otp_required', 'totp_required', 'authenticated']),
  challengeId: z.string().optional(),
  emailMasked: z.string(),
  resendAfterSeconds: z.number().int().min(0).default(60),
  user: UserSchema.optional(),
  csrfToken: z.string().optional(),
});

export const VerifyOtpRequestSchema = z.object({
  challengeId: z.string().min(1),
  code: z.string().regex(/^\d{6}$/, 'OTP must be a 6-digit numeric code'),
  trustDevice: z.boolean().default(false),
});
export const VerifyLoginTotpRequestSchema = z
  .object({
    challengeId: z.string().min(1),
    code: z
      .string()
      .regex(/^\d{6}$/, 'Authenticator code must be a 6-digit numeric code')
      .optional(),
    recoveryCode: z.string().min(8).max(64).optional(),
    trustDevice: z.boolean().default(false),
  })
  .refine((v) => Boolean(v.code) !== Boolean(v.recoveryCode), {
    message: 'Provide either a 6-digit authenticator code or a recovery code',
  });
export const VerifyOtpResponseSchema = z.object({
  status: z.literal('authenticated'),
  user: UserSchema,
  csrfToken: z.string().min(16),
  trustedDeviceExpiresAt: IsoDateStringSchema.nullable().optional(),
});

export const ResendOtpRequestSchema = z.object({
  challengeId: z.string().min(1),
});
export const ResendOtpResponseSchema = z.object({
  sent: z.literal(true),
  resendAfterSeconds: z.number().int().min(0),
});

export const CurrentUserResponseSchema = z.object({
  user: UserSchema,
  csrfToken: z.string().min(16),
  trustedDevice: z.boolean(),
});

// ---- Ingestion Webhooks ----
export const IngestAlertItemSchema = z.object({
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
});

export const IngestAlertsRequestSchema = z.object({
  source: z.enum(['alertmanager', 'anomaly_detector', 'synthetic']).default('alertmanager'),
  alerts: z.array(IngestAlertItemSchema).min(1).max(200),
});

export const IngestDeployRequestSchema = DeploymentSchema.omit({ id: true });

export const IngestEventRequestSchema = z.object({
  eventId: z.string().min(1).max(128),
  service: z.string().min(1).max(64),
  kind: z.string().min(1).max(64),
  severity: SeveritySchema.default('info'),
  message: z.string().min(1).max(2000),
  attributes: z.record(z.string(), z.unknown()).default({}),
  timestamp: IsoDateStringSchema,
});

export const IngestAcceptedResponseSchema = z.object({
  accepted: z.number().int().min(0),
  deduplicated: z.number().int().min(0),
  jobIds: z.array(z.string()),
});

// ---- Services & Topology ----
export const TopologyNodeSchema = z.object({
  id: z.string(),
  name: z.string(),
  tier: ServiceSchema.shape.tier,
  healthStatus: HealthStatusSchema,
  openIncidents: z.number().int().min(0),
  errorRate: z.number().min(0).max(1).optional(),
  p95LatencyMs: z.number().min(0).optional(),
  inBlastRadius: z.boolean().default(false),
});

export const TopologyEdgeSchema = z.object({
  id: z.string(),
  source: z.string(),
  target: z.string(),
  rps: z.number().min(0).optional(),
  errorRate: z.number().min(0).max(1).optional(),
  inBlastRadius: z.boolean().default(false),
});

export const TopologyResponseSchema = z.object({
  nodes: z.array(TopologyNodeSchema),
  edges: z.array(TopologyEdgeSchema),
  activeIncidentId: EntityIdSchema.nullable().optional(),
});

// ---- Incidents ----
export const ListIncidentsQuerySchema = PaginationQuerySchema.extend({
  status: IncidentStatusSchema.optional(),
  severity: SeveritySchema.optional(),
  service: z.string().optional(),
  search: z.string().max(120).optional(),
});

export const IncidentDetailResponseSchema = z.object({
  incident: IncidentSchema,
  evidence: z.array(EvidenceSchema),
  hypotheses: z.array(HypothesisSchema),
  agentSteps: z.array(AgentStepSchema),
  actions: z.array(ActionSchema),
  postmortemId: EntityIdSchema.nullable().optional(),
});

export const IncidentTimelineEntrySchema = z.object({
  id: z.string(),
  timestamp: IsoDateStringSchema,
  kind: z.enum(['alert', 'deploy', 'agent_step', 'hypothesis', 'action', 'status_change']),
  title: z.string(),
  detail: z.string().optional(),
  severity: SeveritySchema.optional(),
  sourceRef: z.string().optional(),
});

export const ResolveIncidentRequestSchema = z.object({
  resolutionSummary: z.string().min(5).max(2000),
});

// ---- Model Health, Manual Override & Live Probe (Admin only) ----
export const ModelHealthResponseSchema = z.object({
  models: z.array(ModelHealthEntrySchema),
  recentSwitches: z.array(ModelSwitchEventSchema),
  roleLists: z.record(
    z.string(),
    z.array(z.object({ provider: LlmProviderSchema, model: z.string().min(1).max(160) })),
  ),
  overrides: z.record(
    z.string(),
    z.object({
      provider: LlmProviderSchema,
      model: z.string().min(1).max(160),
      reason: z.string().max(500).optional(),
      updatedAt: IsoDateStringSchema,
    }),
  ),
  catalogLastSyncedAt: IsoDateStringSchema.nullable(),
  syncIntervalSeconds: z.number().int().min(60).default(86400),
});
export type ModelHealthResponse = z.infer<typeof ModelHealthResponseSchema>;

export const ModelTestRequestSchema = z.object({
  provider: z.enum(['groq', 'nvidia', 'ollama']),
  model: z.string().min(1).max(160),
  role: z.string().min(1).max(64).optional(),
});
export type ModelTestRequest = z.infer<typeof ModelTestRequestSchema>;

export const ModelTestResponseSchema = z.object({
  provider: LlmProviderSchema,
  model: z.string(),
  probe: ModelProbeResultSchema,
  entry: ModelHealthEntrySchema.nullable().optional(),
});
export type ModelTestResponse = z.infer<typeof ModelTestResponseSchema>;

export const ModelOverrideRequestSchema = z.object({
  role: z.string().min(1).max(64),
  provider: z.enum(['groq', 'nvidia', 'ollama']).nullable(),
  model: z.string().min(1).max(160).nullable(),
  reason: z.string().max(500).optional(),
});
export type ModelOverrideRequest = z.infer<typeof ModelOverrideRequestSchema>;

// ---- Root-Cause Feedback ----
export const SubmitRootCauseFeedbackRequestSchema = z.object({
  verdict: FeedbackVerdictSchema,
  actualRootCause: z.string().min(2).max(500),
  notes: z.string().max(2000).optional().default(''),
});
export type SubmitRootCauseFeedbackRequest = z.infer<typeof SubmitRootCauseFeedbackRequestSchema>;

export const RootCauseFeedbackListResponseSchema = z.object({
  items: z.array(RootCauseFeedbackSchema),
});
export type RootCauseFeedbackListResponse = z.infer<typeof RootCauseFeedbackListResponseSchema>;

export const ConfirmFeedbackKnowledgeResponseSchema = z.object({
  feedback: RootCauseFeedbackSchema,
  knowledgeDocId: EntityIdSchema,
  chunkCount: z.number().int().min(0),
});
export type ConfirmFeedbackKnowledgeResponse = z.infer<
  typeof ConfirmFeedbackKnowledgeResponseSchema
>;

// ---- Overview Metrics ----
export const OverviewMetricsResponseSchema = z.object({
  healthyServices: z.number().int().min(0),
  totalServices: z.number().int().min(0),
  openIncidents: z.number().int().min(0),
  awaitingApprovals: z.number().int().min(0),
  medianTimeToDiagnosisMs: z.number().int().min(0).nullable(),
  alertNoiseReduction: z.number().min(0).max(1).nullable(),
  killSwitchActive: z.boolean(),
  dataSource: z.enum(['live', 'seed', 'mock']),
  recentIncidents: z.array(IncidentSchema),
});

// ---- Actions & Approvals ----
export const ListActionsQuerySchema = PaginationQuerySchema.extend({
  status: ActionStatusSchema.optional(),
  incidentId: EntityIdSchema.optional(),
  risk: RiskLevelSchema.optional(),
});

export const DryRunActionRequestSchema = TypedActionParamsSchema.and(
  z.object({
    incidentId: EntityIdSchema,
    reason: z.string().min(3).max(500).optional(),
  }),
);

export const DryRunActionResponseSchema = z.object({
  actionId: EntityIdSchema.optional(),
  dryRunResult: DryRunResultSchema,
  risk: RiskLevelSchema,
  rollbackPlan: z.string(),
  requiredRole: RoleSchema,
});

export const ApproveActionRequestSchema = z.object({
  totpCode: z
    .string()
    .regex(/^\d{6}$/, 'TOTP must be a 6-digit numeric code')
    .optional(),
  actionHash: z.string().max(128).optional(),
});

export const RejectActionRequestSchema = z.object({
  reason: z.string().min(3).max(1000),
});

export const TotpSetupResponseSchema = z.object({
  otpauthUri: z.string().min(10),
  manualEntryKey: z.string().min(8),
  recoveryCodes: z.array(z.string()).length(10),
});

export const TotpVerifyRequestSchema = z.object({
  code: z.string().regex(/^\d{6}$/, 'TOTP must be a 6-digit numeric code'),
});

export const KillSwitchRequestSchema = z.object({
  enabled: z.boolean(),
  reason: z.string().min(3).max(500),
});

export const KillSwitchResponseSchema = z.object({
  enabled: z.boolean(),
  updatedBy: z.string(),
  updatedAt: IsoDateStringSchema,
  reason: z.string(),
});

// ---- Chat ----
export const SendChatMessageRequestSchema = z.object({
  sessionId: EntityIdSchema.optional(),
  incidentId: EntityIdSchema.nullable().optional(),
  message: z.string().min(1).max(4000),
  timezone: z.string().max(80).default('UTC'),
});

export const ChatHistoryResponseSchema = z.object({
  sessionId: EntityIdSchema,
  messages: z.array(ChatMessageSchema),
});

// ---- Postmortems ----
export const UpdatePostmortemRequestSchema = z.object({
  title: z.string().min(1).max(240).optional(),
  summary: z.string().min(1).max(4000).optional(),
  impact: z.string().min(1).max(4000).optional(),
  rootCause: z.string().min(1).max(4000).optional(),
  followUps: z.array(PostmortemFollowUpSchema).optional(),
  lessonsLearned: z.array(z.string()).optional(),
  status: PostmortemSchema.shape.status.optional(),
});

// ---- Knowledge ----
export const KnowledgeSearchRequestSchema = z.object({
  query: z.string().min(2).max(500),
  service: z.string().max(64).optional(),
  topK: z.number().int().min(1).max(20).default(5),
});
export const KnowledgeSearchResponseSchema = z.object({
  query: z.string(),
  citations: z.array(KnowledgeCitationSchema),
  noRelevantMatch: z.boolean(),
});

// ---- Eval ----
export const TriggerEvalRequestSchema = z.object({
  label: z.string().min(1).max(160),
  provider: EvalRunSchema.shape.config.shape.provider.default('recorded'),
  mode: EvalRunSchema.shape.config.shape.mode.default('multi_agent'),
  ragEnabled: z.boolean().default(true),
  scenarioIds: z.array(z.string()).optional(),
});

// ---- Users & API Keys ----
export const UpdateUserRoleRequestSchema = z.object({
  role: RoleSchema,
});

export const CreateApiKeyRequestSchema = z.object({
  name: z.string().min(1).max(120),
  scopes: ApiKeySchema.shape.scopes.min(1),
  expiresAt: IsoDateStringSchema.nullable().optional(),
});
export const CreateApiKeyResponseSchema = z.object({
  apiKey: ApiKeySchema,
  /** Returned strictly ONCE on creation. */
  plaintextKey: z.string().min(24),
});
