import type {
  Action,
  ActionType,
  AgentStep,
  ApiError,
  ApiKey,
  AuditLog,
  ChatMessage,
  ConfirmFeedbackKnowledgeResponse,
  DryRunResult,
  EvalRun,
  Evidence,
  FeedbackVerdict,
  HealthStatus,
  Hypothesis,
  Incident as SharedIncident,
  IncidentStatus,
  InvestigationVerdict,
  KnowledgeCitation,
  KnowledgeDoc,
  ModelHealthEntry,
  ModelHealthResponse,
  ModelHealthStatus,
  ModelOverrideRequest,
  ModelProbeResult,
  ModelSwitchEvent,
  ModelSwitchReason,
  ModelTestRequest,
  ModelTestResponse,
  Organization,
  Postmortem,
  ProposedActionType,
  RiskLevel,
  Role,
  RootCauseFeedback,
  RootCauseFeedbackListResponse,
  Service,
  Severity,
  SubmitRootCauseFeedbackRequest,
  User,
} from '@opspilot/shared';

/** Incident extended with optional Step-0 verdict fields when returned by live APIs. */
export type Incident = SharedIncident & {
  verdict?: InvestigationVerdict;
  proposedAction?: ProposedActionType | null;
};

export type {
  Action,
  ActionType,
  AgentStep,
  ApiError,
  ApiKey,
  AuditLog,
  ChatMessage,
  ConfirmFeedbackKnowledgeResponse,
  DryRunResult,
  EvalRun,
  Evidence,
  FeedbackVerdict,
  HealthStatus,
  Hypothesis,
  IncidentStatus,
  InvestigationVerdict,
  KnowledgeCitation,
  KnowledgeDoc,
  ModelHealthEntry,
  ModelHealthResponse,
  ModelHealthStatus,
  ModelOverrideRequest,
  ModelProbeResult,
  ModelSwitchEvent,
  ModelSwitchReason,
  ModelTestRequest,
  ModelTestResponse,
  Organization,
  Postmortem,
  ProposedActionType,
  RiskLevel,
  Role,
  RootCauseFeedback,
  RootCauseFeedbackListResponse,
  Service,
  Severity,
  SubmitRootCauseFeedbackRequest,
  User,
};

export interface PaginatedResponse<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface OverviewMetrics {
  healthyServices: number;
  totalServices: number;
  openIncidents: number;
  awaitingApprovals: number;
  medianTimeToDiagnosisMs: number | null;
  alertNoiseReduction: number | null;
  killSwitchActive: boolean;
  dataSource: 'live' | 'seed' | 'mock';
  recentIncidents: Incident[];
}

export interface TopologyNode {
  id: string;
  name: string;
  tier: Service['tier'];
  healthStatus: HealthStatus;
  openIncidents: number;
  errorRate?: number;
  p95LatencyMs?: number;
  inBlastRadius: boolean;
}

export interface TopologyEdge {
  id: string;
  source: string;
  target: string;
  rps?: number;
  errorRate?: number;
  inBlastRadius: boolean;
}

export interface TopologyResponse {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  activeIncidentId?: string | null;
}

export interface IncidentDetailResponse {
  incident: Incident;
  evidence: Evidence[];
  hypotheses: Hypothesis[];
  agentSteps: AgentStep[];
  actions: Action[];
  postmortemId?: string | null;
}

export interface IncidentTimelineEntry {
  id: string;
  timestamp: string;
  kind: 'alert' | 'deploy' | 'agent_step' | 'hypothesis' | 'action' | 'status_change';
  title: string;
  detail?: string;
  severity?: Severity;
  sourceRef?: string;
}

export interface AuthSessionResponse {
  status: 'otp_required' | 'totp_required' | 'authenticated';
  challengeId?: string;
  emailMasked: string;
  resendAfterSeconds: number;
  user?: User;
  csrfToken?: string;
}

export interface VerifyOtpResponse {
  status: 'authenticated';
  user: User;
  csrfToken: string;
  trustedDeviceExpiresAt?: string | null;
}

export interface CurrentUserResponse {
  user: User;
  csrfToken: string;
  trustedDevice: boolean;
}

export interface KillSwitchState {
  enabled: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
  reason: string;
}

export interface KnowledgeSearchResponse {
  query: string;
  citations: KnowledgeCitation[];
  noRelevantMatch: boolean;
}

export interface CreateApiKeyResponse {
  apiKey: ApiKey;
  plaintextKey: string;
}

export interface TrustedDevice {
  id: string;
  label?: string;
  createdAt?: string;
  lastUsedAt?: string;
  expiresAt: string;
  current: boolean;
}

export interface TotpSetupResponse {
  otpauthUri: string;
  manualEntryKey: string;
  recoveryCodes: string[];
}

export interface TotpConfirmResponse {
  enabled: true;
  recoveryCodes?: string[];
}

export interface AuditChainVerifyResponse {
  valid: boolean;
  checkedCount: number;
  brokenAtId?: string | null;
  reason?: string | null;
  verifiedAt: string;
}

export interface ApproveActionPayload {
  totpCode?: string;
  actionHash?: string;
}

export interface OrganizationSummary {
  id: string;
  name: string;
  slug: string;
  allowCloudLlm: boolean;
  killSwitchEnabled: boolean;
  customRedactionPatterns?: string[];
}

export interface UpdateOrganizationPayload {
  name?: string;
  allowCloudLlm?: boolean;
  customRedactionPatterns?: string[];
}

export type DryRunActionInput =
  | {
      incidentId: string;
      type: 'restart';
      params: { service: string; reason: string };
    }
  | {
      incidentId: string;
      type: 'rollback';
      params: { service: string; targetSha: string; currentSha?: string };
    }
  | {
      incidentId: string;
      type: 'scale';
      params: { service: string; targetReplicas: number; currentReplicas?: number };
    }
  | {
      incidentId: string;
      type: 'feature_flag';
      params: { service: string; flagKey: string; enabled: boolean };
    };

export interface DryRunActionResponse {
  actionId: string;
  dryRunResult: DryRunResult;
  risk: RiskLevel;
  rollbackPlan: string;
  requiredRole: Role;
  actionHash?: string;
}

export interface ChatHistoryResponse {
  sessionId: string;
  messages: ChatMessage[];
}

export interface ChatSendResponse {
  sessionId: string;
  messageId: string;
  status: 'streaming';
  replyPreview?: string;
  citations?: KnowledgeCitation[];
  evidenceIds?: string[];
}

export interface ListIncidentsParams {
  page?: number;
  limit?: number;
  status?: IncidentStatus;
  severity?: Severity;
  service?: string;
  search?: string;
}

export interface ListActionsParams {
  page?: number;
  limit?: number;
  status?: Action['status'];
  incidentId?: string;
  risk?: RiskLevel;
}

export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly requestId: string;
  readonly details?: Record<string, unknown>;

  constructor(
    message: string,
    options: {
      code: string;
      status: number;
      requestId: string;
      details?: Record<string, unknown>;
    },
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.code = options.code;
    this.status = options.status;
    this.requestId = options.requestId;
    this.details = options.details;
  }
}
