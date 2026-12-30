import { z } from 'zod';

/** MongoDB ObjectId or UUID string identifier. */
export const EntityIdSchema = z.string().min(1).max(128);
export type EntityId = z.infer<typeof EntityIdSchema>;

/** ISO-8601 UTC timestamp string. */
export const IsoDateStringSchema = z.iso.datetime({ offset: true });
export type IsoDateString = z.infer<typeof IsoDateStringSchema>;

/** Role-based access control levels (PDF enterprise 4-role model + legacy `operator` alias). */
export const RoleSchema = z.enum(['viewer', 'operator', 'responder', 'approver', 'admin']);
export type Role = z.infer<typeof RoleSchema>;

/** Incident and alert severity levels (paired with icon + label in UI). */
export const SeveritySchema = z.enum(['info', 'low', 'medium', 'high', 'critical']);
export type Severity = z.infer<typeof SeveritySchema>;

/** Service health states derived from live telemetry & open incidents. */
export const HealthStatusSchema = z.enum(['healthy', 'degraded', 'down', 'unknown']);
export type HealthStatus = z.infer<typeof HealthStatusSchema>;

/** Incident lifecycle states (includes PDF `mitigating` and `inconclusive`). */
export const IncidentStatusSchema = z.enum([
  'open',
  'investigating',
  'awaiting_approval',
  'mitigating',
  'mitigated',
  'resolved',
  'inconclusive',
]);
export type IncidentStatus = z.infer<typeof IncidentStatusSchema>;

/** Remediation risk levels controlling approval authority. */
export const RiskLevelSchema = z.enum(['low', 'medium', 'high']);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

/** Remediation action lifecycle states. */
export const ActionStatusSchema = z.enum([
  'pending',
  'approved',
  'rejected',
  'expired',
  'executing',
  'verified',
  'unrecovered',
  'reverted',
  'failed',
]);
export type ActionStatus = z.infer<typeof ActionStatusSchema>;

/** Allow-listed remediation action types (free-form shell commands forbidden). */
export const ActionTypeSchema = z.enum(['restart', 'rollback', 'scale', 'feature_flag']);
export type ActionType = z.infer<typeof ActionTypeSchema>;

/** Advisory action types emitted by the AI investigator (includes explicit `none`). */
export const ProposedActionTypeSchema = z.enum([
  'restart',
  'rollback',
  'scale',
  'feature_flag',
  'none',
]);
export type ProposedActionType = z.infer<typeof ProposedActionTypeSchema>;

/** Explicit investigation verdict distinguishing quiet/healthy windows from missing telemetry. */
export const InvestigationVerdictSchema = z.enum(['fault', 'no_incident', 'inconclusive']);
export type InvestigationVerdict = z.infer<typeof InvestigationVerdictSchema>;

/** Multi-agent investigator role identifiers. */
export const AgentNameSchema = z.enum([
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
]);
export type AgentName = z.infer<typeof AgentNameSchema>;

/** LLM provider identifiers (local Ollama default option + Groq/NVIDIA + recorded offline mode). */
export const LlmProviderSchema = z.enum(['ollama', 'groq', 'nvidia', 'recorded', 'local']);
export type LlmProvider = z.infer<typeof LlmProviderSchema>;

/** Runtime health status for a configured model in the automatic failover registry. */
export const ModelHealthStatusSchema = z.enum(['active', 'cooling_down', 'retired']);
export type ModelHealthStatus = z.infer<typeof ModelHealthStatusSchema>;

/** Reason code describing why the failover router switched between models. */
export const ModelSwitchReasonSchema = z.enum([
  'retired_404',
  'retired_410',
  'missing_from_catalog',
  'temporary_429',
  'temporary_timeout',
  'temporary_5xx',
  'invalid_json',
  'manual_override',
  'exhausted_discovered',
  'provider_error',
]);
export type ModelSwitchReason = z.infer<typeof ModelSwitchReasonSchema>;

/** Responder verdict on an incident's root-cause diagnosis. */
export const FeedbackVerdictSchema = z.enum(['correct', 'wrong']);
export type FeedbackVerdict = z.infer<typeof FeedbackVerdictSchema>;

/** Notification email categories (informational only — never approval links). */
export const NotificationTypeSchema = z.enum([
  'critical_incident',
  'pending_approval',
  'model_switch',
]);
export type NotificationType = z.infer<typeof NotificationTypeSchema>;

/** Evidence source types collected during investigation. */
export const EvidenceTypeSchema = z.enum([
  'log',
  'metric',
  'trace',
  'deploy',
  'git_diff',
  'runbook',
  'postmortem',
  'anomaly',
]);
export type EvidenceType = z.infer<typeof EvidenceTypeSchema>;

/** Time range bounds for telemetry queries and incident windows. */
export const TimeRangeSchema = z.object({
  start: IsoDateStringSchema,
  end: IsoDateStringSchema,
});
export type TimeRange = z.infer<typeof TimeRangeSchema>;

/** Standard pagination query parameters. */
export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

/** Generic paginated response wrapper. */
export function paginatedResponseSchema<T extends z.ZodType>(itemSchema: T) {
  return z.object({
    items: z.array(itemSchema),
    page: z.number().int().min(1),
    limit: z.number().int().min(1).max(100),
    total: z.number().int().min(0),
    totalPages: z.number().int().min(0),
  });
}

/** Single consistent API error envelope returned by all /api/v1 endpoints. */
export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    details: z.record(z.string(), z.unknown()).optional(),
    requestId: z.string().min(1),
  }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

/** Service health probe response. */
export const HealthProbeSchema = z.object({
  status: z.enum(['ok', 'degraded', 'error']),
  service: z.string(),
  version: z.string(),
  timestamp: IsoDateStringSchema,
  checks: z.record(z.string(), z.enum(['up', 'down', 'skipped'])).optional(),
});
export type HealthProbe = z.infer<typeof HealthProbeSchema>;
