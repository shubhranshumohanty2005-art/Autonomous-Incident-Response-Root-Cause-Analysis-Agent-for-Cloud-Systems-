import {
  SEED_MOCK_ACTIONS,
  SEED_MOCK_AGENT_STEPS,
  SEED_MOCK_API_KEYS,
  SEED_MOCK_AUDIT_LOGS,
  SEED_MOCK_CHAT_MESSAGES,
  SEED_MOCK_CITATIONS,
  SEED_MOCK_EVAL_RUNS,
  SEED_MOCK_EVIDENCE,
  SEED_MOCK_FEEDBACK,
  SEED_MOCK_HYPOTHESES,
  SEED_MOCK_INCIDENTS,
  SEED_MOCK_KNOWLEDGE_DOCS,
  SEED_MOCK_MODEL_HEALTH,
  SEED_MOCK_POSTMORTEMS,
  SEED_MOCK_SERVICES,
  SEED_MOCK_TIMELINE,
  SEED_MOCK_TRUSTED_DEVICES,
  SEED_MOCK_USERS,
} from './mockData';
import {
  ApiClientError,
  type Action,
  type ApiKey,
  type ApproveActionPayload,
  type AuditChainVerifyResponse,
  type AuditLog,
  type AuthSessionResponse,
  type ChatHistoryResponse,
  type ChatMessage,
  type ChatSendResponse,
  type ConfirmFeedbackKnowledgeResponse,
  type CreateApiKeyResponse,
  type CurrentUserResponse,
  type DryRunActionInput,
  type DryRunActionResponse,
  type EvalRun,
  type Incident,
  type IncidentDetailResponse,
  type IncidentTimelineEntry,
  type KillSwitchState,
  type KnowledgeDoc,
  type KnowledgeSearchResponse,
  type ListActionsParams,
  type ListIncidentsParams,
  type ModelHealthResponse,
  type ModelOverrideRequest,
  type ModelTestRequest,
  type ModelTestResponse,
  type OrganizationSummary,
  type OverviewMetrics,
  type PaginatedResponse,
  type Postmortem,
  type RiskLevel,
  type Role,
  type RootCauseFeedback,
  type RootCauseFeedbackListResponse,
  type Service,
  type SubmitRootCauseFeedbackRequest,
  type TopologyResponse,
  type TotpConfirmResponse,
  type TotpSetupResponse,
  type TrustedDevice,
  type UpdateOrganizationPayload,
  type User,
  type VerifyOtpResponse,
} from './types';

function makeId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

function paginate<T>(items: T[], page = 1, limit = 20): PaginatedResponse<T> {
  const safePage = Math.max(1, page);
  const safeLimit = Math.min(100, Math.max(1, limit));
  const start = (safePage - 1) * safeLimit;
  return {
    items: items.slice(start, start + safeLimit),
    page: safePage,
    limit: safeLimit,
    total: items.length,
    totalPages: Math.max(1, Math.ceil(items.length / safeLimit)),
  };
}

class MockStore {
  users: User[] = structuredClone(SEED_MOCK_USERS);
  services: Service[] = structuredClone(SEED_MOCK_SERVICES);
  incidents: Incident[] = structuredClone(SEED_MOCK_INCIDENTS);
  actions: Action[] = structuredClone(SEED_MOCK_ACTIONS);
  postmortems: Postmortem[] = structuredClone(SEED_MOCK_POSTMORTEMS);
  knowledgeDocs: KnowledgeDoc[] = structuredClone(SEED_MOCK_KNOWLEDGE_DOCS);
  apiKeys: ApiKey[] = structuredClone(SEED_MOCK_API_KEYS);
  auditLogs: AuditLog[] = structuredClone(SEED_MOCK_AUDIT_LOGS);
  evalRuns: EvalRun[] = structuredClone(SEED_MOCK_EVAL_RUNS);
  trustedDevices: TrustedDevice[] = structuredClone(SEED_MOCK_TRUSTED_DEVICES);
  chatMessages: ChatMessage[] = structuredClone(SEED_MOCK_CHAT_MESSAGES);
  modelHealth: ModelHealthResponse = structuredClone(SEED_MOCK_MODEL_HEALTH);
  feedback: RootCauseFeedback[] = structuredClone(SEED_MOCK_FEEDBACK);
  killSwitch: KillSwitchState = {
    enabled: false,
    updatedBy: 'system',
    updatedAt: new Date().toISOString(),
    reason: 'Default operational state (mock)',
  };
  organization: OrganizationSummary = {
    id: 'org-default',
    name: 'OpsPilot Demo Org',
    slug: 'default',
    allowCloudLlm: false,
    killSwitchEnabled: false,
    customRedactionPatterns: [],
  };
  otpAttempts = new Map<string, number>();
  otpLockedUntil = new Map<string, number>();
  otpLastSentAt = new Map<string, number>();

  reset(): void {
    this.users = structuredClone(SEED_MOCK_USERS);
    this.services = structuredClone(SEED_MOCK_SERVICES);
    this.incidents = structuredClone(SEED_MOCK_INCIDENTS);
    this.actions = structuredClone(SEED_MOCK_ACTIONS);
    this.postmortems = structuredClone(SEED_MOCK_POSTMORTEMS);
    this.knowledgeDocs = structuredClone(SEED_MOCK_KNOWLEDGE_DOCS);
    this.apiKeys = structuredClone(SEED_MOCK_API_KEYS);
    this.auditLogs = structuredClone(SEED_MOCK_AUDIT_LOGS);
    this.evalRuns = structuredClone(SEED_MOCK_EVAL_RUNS);
    this.trustedDevices = structuredClone(SEED_MOCK_TRUSTED_DEVICES);
    this.chatMessages = structuredClone(SEED_MOCK_CHAT_MESSAGES);
    this.modelHealth = structuredClone(SEED_MOCK_MODEL_HEALTH);
    this.feedback = structuredClone(SEED_MOCK_FEEDBACK);
    this.killSwitch = {
      enabled: false,
      updatedBy: 'system',
      updatedAt: new Date().toISOString(),
      reason: 'Default operational state (mock)',
    };
    this.organization = {
      id: 'org-default',
      name: 'OpsPilot Demo Org',
      slug: 'default',
      allowCloudLlm: false,
      killSwitchEnabled: false,
      customRedactionPatterns: [],
    };
    this.otpAttempts.clear();
    this.otpLockedUntil.clear();
    this.otpLastSentAt.clear();
  }
}

export const mockStore = new MockStore();

const MAX_OTP_ATTEMPTS = 5;
const OTP_LOCK_MS = 15 * 60_000;
const RESEND_COOLDOWN_SEC = 60;

export const mockAdapter = {
  async createSession(_idToken: string): Promise<AuthSessionResponse> {
    const challengeId = makeId('mock-chal');
    mockStore.otpAttempts.set(challengeId, 0);
    mockStore.otpLastSentAt.set(challengeId, Date.now());
    return {
      status: 'otp_required',
      challengeId,
      emailMasked: 'o***@opspilot.local',
      resendAfterSeconds: RESEND_COOLDOWN_SEC,
    };
  },

  async verifyOtp(input: {
    challengeId: string;
    code: string;
    trustDevice: boolean;
  }): Promise<VerifyOtpResponse> {
    const lockedUntil = mockStore.otpLockedUntil.get(input.challengeId) ?? 0;
    if (Date.now() < lockedUntil) {
      throw new ApiClientError(
        'Too many invalid attempts. This verification challenge is locked for 15 minutes.',
        {
          code: 'OTP_LOCKED',
          status: 429,
          requestId: makeId('req'),
        },
      );
    }

    if (input.code !== '123456') {
      const nextAttempts = (mockStore.otpAttempts.get(input.challengeId) ?? 0) + 1;
      mockStore.otpAttempts.set(input.challengeId, nextAttempts);
      if (nextAttempts >= MAX_OTP_ATTEMPTS) {
        mockStore.otpLockedUntil.set(input.challengeId, Date.now() + OTP_LOCK_MS);
        throw new ApiClientError(
          'Maximum verification attempts reached (5/5). Account challenge locked for 15 minutes.',
          {
            code: 'OTP_LOCKED',
            status: 429,
            requestId: makeId('req'),
          },
        );
      }
      const remaining = MAX_OTP_ATTEMPTS - nextAttempts;
      throw new ApiClientError(
        `Invalid verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining. (Mock code: 123456)`,
        {
          code: 'INVALID_OTP',
          status: 401,
          requestId: makeId('req'),
          details: { attemptsRemaining: remaining },
        },
      );
    }

    mockStore.otpAttempts.delete(input.challengeId);
    const user = mockStore.users[0]!;
    return {
      status: 'authenticated',
      user,
      csrfToken: 'mock-csrf-token-0123456789abcdef',
      trustedDeviceExpiresAt: input.trustDevice
        ? new Date(Date.now() + 7 * 86_400_000).toISOString()
        : null,
    };
  },

  async verifyLoginTotp(input: {
    challengeId: string;
    code?: string;
    recoveryCode?: string;
  }): Promise<VerifyOtpResponse> {
    const validTotp = input.code === '123456';
    const validRecovery = input.recoveryCode === 'OPSP-1A2B-3C4D';
    if (!validTotp && !validRecovery) {
      throw new ApiClientError('Invalid or already used authenticator code', {
        code: 'INVALID_TOTP',
        status: 401,
        requestId: makeId('req'),
      });
    }
    const user = mockStore.users[0]!;
    return {
      status: 'authenticated',
      user: { ...user, totpEnabled: true },
      csrfToken: 'mock-csrf-token-0123456789abcdef',
      trustedDeviceExpiresAt: null,
    };
  },

  async resendOtp(challengeId: string): Promise<{ sent: true; resendAfterSeconds: number }> {
    const lastSent = mockStore.otpLastSentAt.get(challengeId) ?? 0;
    const elapsedSec = Math.floor((Date.now() - lastSent) / 1000);
    if (elapsedSec < RESEND_COOLDOWN_SEC) {
      const wait = RESEND_COOLDOWN_SEC - elapsedSec;
      throw new ApiClientError(`Please wait ${wait}s before requesting another code.`, {
        code: 'OTP_RESEND_COOLDOWN',
        status: 429,
        requestId: makeId('req'),
        details: { retryAfterSeconds: wait },
      });
    }
    mockStore.otpLastSentAt.set(challengeId, Date.now());
    return { sent: true, resendAfterSeconds: RESEND_COOLDOWN_SEC };
  },

  async getCurrentUser(): Promise<CurrentUserResponse> {
    return {
      user: mockStore.users[0]!,
      csrfToken: 'mock-csrf-token-0123456789abcdef',
      trustedDevice: false,
    };
  },

  async logout(): Promise<{ ok: true }> {
    return { ok: true };
  },

  async getOverview(): Promise<OverviewMetrics> {
    const openIncidents = mockStore.incidents.filter((i) => i.status !== 'resolved').length;
    const awaitingApprovals = mockStore.actions.filter((a) => a.status === 'pending').length;
    return {
      healthyServices: mockStore.services.filter((s) => s.healthStatus === 'healthy').length,
      totalServices: mockStore.services.length,
      openIncidents,
      awaitingApprovals,
      medianTimeToDiagnosisMs: null,
      alertNoiseReduction: null,
      killSwitchActive: mockStore.killSwitch.enabled,
      dataSource: 'mock',
      recentIncidents: mockStore.incidents.slice(0, 5),
    };
  },

  async getServices(): Promise<PaginatedResponse<Service>> {
    return paginate(mockStore.services, 1, 50);
  },

  async getTopology(incidentId?: string): Promise<TopologyResponse> {
    const activeIncident =
      mockStore.incidents.find((i) => i.id === incidentId) ??
      mockStore.incidents.find((i) => i.status !== 'resolved') ??
      null;
    const impacted = new Set(activeIncident?.services ?? []);

    const metricsByService: Record<string, { errorRate: number; p95LatencyMs: number }> = {
      gateway: { errorRate: 0.082, p95LatencyMs: 412 },
      catalog: { errorRate: 0.004, p95LatencyMs: 118 },
      checkout: { errorRate: 0.284, p95LatencyMs: 1890 },
      payment: { errorRate: 0.001, p95LatencyMs: 48 },
    };

    return {
      nodes: mockStore.services.map((s) => ({
        id: s.name,
        name: s.name,
        tier: s.tier,
        healthStatus: s.healthStatus,
        openIncidents: impacted.has(s.name) ? 1 : 0,
        errorRate: metricsByService[s.name]?.errorRate,
        p95LatencyMs: metricsByService[s.name]?.p95LatencyMs,
        inBlastRadius: impacted.has(s.name),
      })),
      edges: mockStore.services.flatMap((s) =>
        s.dependencies.map((dep) => ({
          id: `${s.name}->${dep}`,
          source: s.name,
          target: dep,
          rps: s.name === 'gateway' ? (dep === 'catalog' ? 140 : 62) : 58,
          errorRate: s.name === 'gateway' && dep === 'checkout' ? 0.284 : 0.003,
          inBlastRadius: impacted.has(s.name) && impacted.has(dep),
        })),
      ),
      activeIncidentId: activeIncident?.id ?? null,
    };
  },

  async listIncidents(params: ListIncidentsParams = {}): Promise<PaginatedResponse<Incident>> {
    let items = [...mockStore.incidents];
    if (params.status) {
      items = items.filter((i) => i.status === params.status);
    }
    if (params.severity) {
      items = items.filter((i) => i.severity === params.severity);
    }
    if (params.service) {
      items = items.filter((i) => i.services.includes(params.service!));
    }
    if (params.search?.trim()) {
      const q = params.search.trim().toLowerCase();
      items = items.filter(
        (i) =>
          i.title.toLowerCase().includes(q) ||
          i.id.toLowerCase().includes(q) ||
          i.services.some((s) => s.toLowerCase().includes(q)) ||
          (i.rootCause ?? '').toLowerCase().includes(q),
      );
    }
    return paginate(items, params.page ?? 1, params.limit ?? 10);
  },

  async getIncidentDetail(id: string): Promise<IncidentDetailResponse> {
    const incident = mockStore.incidents.find((i) => i.id === id);
    if (!incident) {
      throw new ApiClientError(`Incident ${id} was not found.`, {
        code: 'NOT_FOUND',
        status: 404,
        requestId: makeId('req'),
      });
    }
    const evidence = SEED_MOCK_EVIDENCE.filter((e) => e.incidentId === id);
    const hypotheses = SEED_MOCK_HYPOTHESES.filter((h) => h.incidentId === id).sort(
      (a, b) => a.rank - b.rank,
    );
    const agentSteps = SEED_MOCK_AGENT_STEPS.filter((s) => s.incidentId === id).sort(
      (a, b) => a.stepIndex - b.stepIndex,
    );
    const actions = mockStore.actions.filter((a) => a.incidentId === id);
    const postmortem = mockStore.postmortems.find((p) => p.incidentId === id);

    return {
      incident,
      evidence,
      hypotheses,
      agentSteps,
      actions,
      postmortemId: postmortem?.id ?? null,
    };
  },

  async getIncidentTimeline(id: string): Promise<IncidentTimelineEntry[]> {
    const exists = mockStore.incidents.some((i) => i.id === id);
    if (!exists) return [];
    if (id === 'inc-mock-001') return SEED_MOCK_TIMELINE;
    return [
      {
        id: makeId('tl'),
        timestamp: new Date().toISOString(),
        kind: 'status_change',
        title: `Incident ${id} tracked in mock mode`,
        detail: 'No extended timeline events recorded for this fixture.',
        severity: 'info',
      },
    ];
  },

  async reinvestigateIncident(id: string): Promise<{ ok: true }> {
    const incident = mockStore.incidents.find((i) => i.id === id);
    if (!incident) {
      throw new ApiClientError('Incident not found', {
        code: 'NOT_FOUND',
        status: 404,
        requestId: makeId('req'),
      });
    }
    incident.status = 'investigating';
    incident.updatedAt = new Date().toISOString();
    return { ok: true };
  },

  async resolveIncident(id: string, resolutionSummary: string): Promise<Incident> {
    const incident = mockStore.incidents.find((i) => i.id === id);
    if (!incident) {
      throw new ApiClientError('Incident not found', {
        code: 'NOT_FOUND',
        status: 404,
        requestId: makeId('req'),
      });
    }
    incident.status = 'resolved';
    incident.resolvedAt = new Date().toISOString();
    incident.rootCause = incident.rootCause ?? resolutionSummary;
    incident.summary = resolutionSummary;
    incident.updatedAt = new Date().toISOString();
    return { ...incident };
  },

  async listActions(params: ListActionsParams = {}): Promise<PaginatedResponse<Action>> {
    let items = [...mockStore.actions];
    if (params.status) items = items.filter((a) => a.status === params.status);
    if (params.incidentId) items = items.filter((a) => a.incidentId === params.incidentId);
    if (params.risk) items = items.filter((a) => a.risk === params.risk);
    return paginate(items, params.page ?? 1, params.limit ?? 20);
  },

  async dryRunAction(input: DryRunActionInput, actorEmail: string): Promise<DryRunActionResponse> {
    const risk: RiskLevel =
      input.type === 'restart' ? 'low' : input.type === 'feature_flag' ? 'high' : 'medium';
    const requiredRole: Role = risk === 'high' ? 'admin' : 'approver';
    const now = new Date().toISOString();
    const rollbackPlan =
      input.type === 'restart'
        ? `Verify health of ${input.params.service}; roll back deployment if error rate stays elevated.`
        : input.type === 'rollback'
          ? `Re-deploy previous SHA if rollback on ${input.params.service} does not restore latency/error SLOs.`
          : input.type === 'scale'
            ? `Restore replica count on ${input.params.service} to ${input.params.currentReplicas ?? 1}.`
            : `Toggle feature flag ${input.params.flagKey} on ${input.params.service} back to ${String(!input.params.enabled)}.`;
    const actionHash = `mocksha256_${input.type}_${input.params.service}_${Date.now().toString(16)}`;
    const dryRunResult = {
      summary: `[MOCK] Dry-run simulated ${input.type} on ${input.params.service}.`,
      expectedEffect: `Simulated reversible ${input.type} action for incident ${input.incidentId}.`,
      affectedServices: [input.params.service],
      warnings: ['Mock simulation only — no runtime state changed.'],
      reversible: true,
      simulatedAt: now,
    };
    const action: Action = {
      id: makeId('act-mock'),
      orgId: mockStore.organization.id,
      incidentId: input.incidentId,
      type: input.type,
      params: input.params,
      risk,
      currentVersion:
        input.type === 'rollback'
          ? input.params.currentSha ?? null
          : input.type === 'scale'
            ? String(input.params.currentReplicas ?? 1)
            : null,
      targetVersion:
        input.type === 'rollback'
          ? input.params.targetSha
          : input.type === 'scale'
            ? String(input.params.targetReplicas)
            : input.type === 'feature_flag'
              ? `${input.params.flagKey}=${String(input.params.enabled)}`
              : null,
      actionHash,
      dryRunResult,
      status: 'pending',
      requestedBy: actorEmail,
      approvedBy: null,
      rejectionReason: null,
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      rollbackPlan,
      evidenceIds: [],
      createdAt: now,
      updatedAt: now,
    };
    mockStore.actions.unshift(action);
    return {
      actionId: action.id,
      dryRunResult,
      risk,
      rollbackPlan,
      requiredRole,
      actionHash,
    };
  },

  async approveAction(
    id: string,
    actorEmail: string,
    payload?: ApproveActionPayload,
  ): Promise<Action> {
    if (mockStore.killSwitch.enabled) {
      throw new ApiClientError(
        'Global remediation kill switch is active. Approval execution is paused.',
        {
          code: 'KILL_SWITCH_ACTIVE',
          status: 409,
          requestId: makeId('req'),
        },
      );
    }
    const action = mockStore.actions.find((a) => a.id === id);
    if (!action) {
      throw new ApiClientError('Action not found', {
        code: 'NOT_FOUND',
        status: 404,
        requestId: makeId('req'),
      });
    }
    if (
      payload?.actionHash &&
      action.actionHash &&
      payload.actionHash !== action.actionHash
    ) {
      throw new ApiClientError(
        'Action hash mismatch: target parameters changed since proposal.',
        {
          code: 'ACTION_HASH_MISMATCH',
          status: 409,
          requestId: makeId('req'),
        },
      );
    }
    if (action.risk === 'high' && (!payload?.totpCode || !/^\d{6}$/.test(payload.totpCode))) {
      throw new ApiClientError('A fresh 6-digit TOTP code is required for high-risk approvals.', {
        code: 'TOTP_REQUIRED',
        status: 403,
        requestId: makeId('req'),
      });
    }
    action.status = 'approved';
    action.approvedBy = actorEmail;
    action.updatedAt = new Date().toISOString();
    mockStore.auditLogs.unshift({
      id: makeId('aud'),
      orgId: action.orgId ?? 'org-default',
      prevHash: mockStore.auditLogs[0]?.entryHash ?? 'GENESIS',
      entryHash: `mockhash_${Date.now().toString(16)}`,
      actorId: actorEmail,
      actorRole: action.risk === 'high' ? 'admin' : 'approver',
      eventType: 'action.approved',
      resourceType: 'action',
      resourceId: action.id,
      outcome: 'succeeded',
      metadata: {
        risk: action.risk,
        type: action.type,
        totpVerified: Boolean(payload?.totpCode),
        mock: true,
      },
      createdAt: new Date().toISOString(),
    });
    return { ...action };
  },

  async rejectAction(id: string, reason: string, actorEmail: string): Promise<Action> {
    const action = mockStore.actions.find((a) => a.id === id);
    if (!action) {
      throw new ApiClientError('Action not found', {
        code: 'NOT_FOUND',
        status: 404,
        requestId: makeId('req'),
      });
    }
    action.status = 'rejected';
    action.rejectionReason = reason;
    action.updatedAt = new Date().toISOString();
    mockStore.auditLogs.unshift({
      id: makeId('aud'),
      orgId: 'org-default',
      prevHash: 'GENESIS',
      actorId: actorEmail,
      actorRole: 'operator',
      eventType: 'action.rejected',
      resourceType: 'action',
      resourceId: action.id,
      outcome: 'succeeded',
      metadata: { reason, mock: true },
      createdAt: new Date().toISOString(),
    });
    return { ...action };
  },

  async getKillSwitchState(): Promise<KillSwitchState> {
    return { ...mockStore.killSwitch };
  },

  async toggleKillSwitch(enabled: boolean, reason: string, actorEmail: string): Promise<KillSwitchState> {
    mockStore.killSwitch = {
      enabled,
      reason,
      updatedBy: actorEmail,
      updatedAt: new Date().toISOString(),
    };
    mockStore.auditLogs.unshift({
      id: makeId('aud'),
      orgId: 'org-default',
      prevHash: 'GENESIS',
      actorId: actorEmail,
      actorRole: 'admin',
      eventType: enabled ? 'kill_switch.enabled' : 'kill_switch.disabled',
      resourceType: 'system',
      resourceId: 'remediation_kill_switch',
      outcome: 'succeeded',
      metadata: { reason, mock: true },
      createdAt: new Date().toISOString(),
    });
    return { ...mockStore.killSwitch };
  },

  async sendChat(input: {
    sessionId?: string;
    incidentId?: string | null;
    message: string;
    timezone: string;
  }): Promise<ChatSendResponse> {
    const sessionId = input.sessionId ?? 'sess-mock-default';
    const messageId = makeId('msg');
    const q = input.message.toLowerCase();
    const relevantCitations = SEED_MOCK_CITATIONS.filter(
      (c) =>
        q.includes('checkout') ||
        q.includes('timeout') ||
        q.includes('rollback')
          ? c.chunkId === 'chunk-mock-checkout-01'
          : q.includes('catalog') || q.includes('latency') || q.includes('scale')
            ? c.chunkId === 'chunk-mock-catalog-02'
            : q.includes('topology') || q.includes('gateway') || q.includes('blast')
              ? c.chunkId === 'chunk-mock-arch-01'
              : false,
    );

    const hasMatch = relevantCitations.length > 0 || q.includes('incident') || q.includes('5xx');
    const replyPreview = hasMatch
      ? `[MOCK • ${input.timezone}] Based on attached mock telemetry and runbooks: checkout 5xx errors spiked to 28.4% shortly after deploy 9f8e7d6c5b4a lowered paymentTimeoutMs from 2000ms to 50ms. Recommended mitigation is a reversible rollback to 1a2b3c4d5e6f (pending approval).`
      : `[MOCK • ${input.timezone}] I could not find grounded evidence matching "${input.message}" in the current mock fixtures. Please check the Knowledge base or refine your query with a service name (gateway, catalog, checkout, payment).`;

    return {
      sessionId,
      messageId,
      status: 'streaming',
      replyPreview,
      citations: hasMatch && relevantCitations.length > 0 ? relevantCitations : [SEED_MOCK_CITATIONS[0]!],
      evidenceIds: hasMatch ? ['ev-mock-dep-01', 'ev-mock-log-01'] : [],
    };
  },

  async getChatHistory(sessionId: string): Promise<ChatHistoryResponse> {
    return {
      sessionId,
      messages: structuredClone(mockStore.chatMessages),
    };
  },

  async listPostmortems(): Promise<PaginatedResponse<Postmortem>> {
    return paginate(mockStore.postmortems, 1, 20);
  },

  async updatePostmortem(id: string, patch: Partial<Postmortem>): Promise<Postmortem> {
    const pm = mockStore.postmortems.find((p) => p.id === id);
    if (!pm) {
      throw new ApiClientError('Postmortem not found', {
        code: 'NOT_FOUND',
        status: 404,
        requestId: makeId('req'),
      });
    }
    Object.assign(pm, patch, { updatedAt: new Date().toISOString() });
    return structuredClone(pm);
  },

  async listKnowledge(): Promise<PaginatedResponse<KnowledgeDoc>> {
    return paginate(mockStore.knowledgeDocs, 1, 50);
  },

  async searchKnowledge(query: string, service?: string): Promise<KnowledgeSearchResponse> {
    const normalized = query.trim().toLowerCase();
    const matches = SEED_MOCK_CITATIONS.filter((c) => {
      const doc = mockStore.knowledgeDocs.find((d) => d.id === c.docId);
      const serviceOk = !service || (doc?.services.includes(service) ?? false);
      const textMatch =
        c.title.toLowerCase().includes(normalized) ||
        c.heading.toLowerCase().includes(normalized) ||
        c.excerpt.toLowerCase().includes(normalized) ||
        (doc?.tags.some((t) => normalized.includes(t)) ?? false) ||
        (doc?.services.some((s) => normalized.includes(s)) ?? false);
      return serviceOk && textMatch;
    });

    return {
      query,
      citations: matches,
      noRelevantMatch: matches.length === 0,
    };
  },

  async listEvalRuns(): Promise<PaginatedResponse<EvalRun>> {
    return paginate(mockStore.evalRuns, 1, 20);
  },

  async triggerEvalRun(
    label: string,
    mode: 'multi_agent' | 'single_agent',
    ragEnabled: boolean,
    provider: EvalRun['config']['provider'] = 'recorded',
  ): Promise<EvalRun> {
    const run: EvalRun = {
      id: makeId('eval-mock'),
      label: `[MOCK] ${label}`,
      config: {
        provider,
        mode,
        ragEnabled,
        scenarioCount: 4,
      },
      metrics: {
        top1Accuracy: 0,
        top3Accuracy: 0,
        medianDiagnosisMs: 0,
        alertNoiseReduction: 0,
        citationValidity: 0,
        totalTokens: 0,
        avgLatencyMs: 0,
      },
      status: 'queued',
      results: [],
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    mockStore.evalRuns.unshift(run);
    return { ...run };
  },

  async listUsers(): Promise<PaginatedResponse<User>> {
    return paginate(mockStore.users, 1, 50);
  },

  async updateUserRole(userId: string, role: Role): Promise<User> {
    const user = mockStore.users.find((u) => u.id === userId);
    if (!user) {
      throw new ApiClientError('User not found', {
        code: 'NOT_FOUND',
        status: 404,
        requestId: makeId('req'),
      });
    }
    user.role = role;
    user.updatedAt = new Date().toISOString();
    mockStore.auditLogs.unshift({
      id: makeId('aud'),
      orgId: 'org-default',
      prevHash: 'GENESIS',
      actorId: mockStore.users[0]?.email ?? 'admin',
      actorRole: 'admin',
      eventType: 'user.role_updated',
      resourceType: 'user',
      resourceId: user.id,
      outcome: 'succeeded',
      metadata: { role, mock: true },
      createdAt: new Date().toISOString(),
    });
    return { ...user };
  },

  async listApiKeys(): Promise<PaginatedResponse<ApiKey>> {
    return paginate(mockStore.apiKeys, 1, 50);
  },

  async createApiKey(name: string, scopes: ApiKey['scopes']): Promise<CreateApiKeyResponse> {
    const suffix = Math.random().toString(36).slice(2, 10);
    const plaintextKey = `opsp_mock_${suffix}_${Math.random().toString(36).slice(2, 18)}`;
    const apiKey: ApiKey = {
      id: makeId('key-mock'),
      name,
      prefix: `opsp_mock_${suffix.slice(0, 4)}`,
      scopes,
      createdBy: mockStore.users[0]?.id ?? 'usr-mock-admin-01',
      lastUsedAt: null,
      expiresAt: null,
      revokedAt: null,
      createdAt: new Date().toISOString(),
    };
    mockStore.apiKeys.unshift(apiKey);
    return { apiKey, plaintextKey };
  },

  async revokeApiKey(id: string): Promise<ApiKey> {
    const key = mockStore.apiKeys.find((k) => k.id === id);
    if (!key) {
      throw new ApiClientError('API key not found', {
        code: 'NOT_FOUND',
        status: 404,
        requestId: makeId('req'),
      });
    }
    key.revokedAt = new Date().toISOString();
    return { ...key };
  },

  async listAuditLogs(): Promise<PaginatedResponse<AuditLog>> {
    return paginate(mockStore.auditLogs, 1, 50);
  },

  async listTrustedDevices(): Promise<TrustedDevice[]> {
    return [...mockStore.trustedDevices];
  },

  async revokeTrustedDevice(id: string): Promise<TrustedDevice[]> {
    mockStore.trustedDevices = mockStore.trustedDevices.filter((d) => d.id !== id);
    return [...mockStore.trustedDevices];
  },

  async setupTotp(): Promise<TotpSetupResponse> {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const bytes = new Uint8Array(24);
    globalThis.crypto.getRandomValues(bytes);
    let mockKey = '';
    for (const byte of bytes) {
      mockKey += alphabet[byte % alphabet.length];
    }
    return {
      otpauthUri: `otpauth://totp/OpsPilot:admin%40opspilot.local?secret=${mockKey}&issuer=OpsPilot&algorithm=SHA1&digits=6&period=30`,
      manualEntryKey: mockKey,
      recoveryCodes: [
        'OPSP-1A2B-3C4D',
        'OPSP-5E6F-7G8H',
        'OPSP-9J0K-1L2M',
        'OPSP-3N4P-5Q6R',
        'OPSP-7S8T-9U0V',
        'OPSP-2W3X-4Y5Z',
        'OPSP-6A7B-8C9D',
        'OPSP-0E1F-2G3H',
        'OPSP-4J5K-6L7M',
        'OPSP-8N9P-0Q1R',
      ],
    };
  },

  async cancelTotp(): Promise<{ cancelled: true; invalidatedPending: boolean }> {
    return { cancelled: true, invalidatedPending: true };
  },

  async confirmTotp(code: string): Promise<TotpConfirmResponse> {
    if (!/^\d{6}$/.test(code)) {
      throw new ApiClientError('Enter a valid 6-digit authenticator code.', {
        code: 'INVALID_TOTP',
        status: 400,
        requestId: makeId('req'),
      });
    }
    return { enabled: true };
  },

  async verifyTotp(code: string): Promise<{ valid: boolean }> {
    if (!/^\d{6}$/.test(code)) {
      throw new ApiClientError('Invalid 6-digit TOTP code.', {
        code: 'INVALID_TOTP',
        status: 401,
        requestId: makeId('req'),
      });
    }
    return { valid: true };
  },

  async verifyAuditChain(): Promise<AuditChainVerifyResponse> {
    return {
      valid: true,
      checkedCount: mockStore.auditLogs.length,
      brokenAtId: null,
      reason: null,
      verifiedAt: new Date().toISOString(),
    };
  },

  async getOrganization(): Promise<OrganizationSummary> {
    return {
      ...mockStore.organization,
      killSwitchEnabled: mockStore.killSwitch.enabled,
    };
  },

  async updateOrganization(patch: UpdateOrganizationPayload): Promise<OrganizationSummary> {
    mockStore.organization = {
      ...mockStore.organization,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.allowCloudLlm !== undefined ? { allowCloudLlm: patch.allowCloudLlm } : {}),
      ...(patch.customRedactionPatterns !== undefined
        ? { customRedactionPatterns: patch.customRedactionPatterns }
        : {}),
      killSwitchEnabled: mockStore.killSwitch.enabled,
    };
    return { ...mockStore.organization };
  },

  async getModelHealth(): Promise<ModelHealthResponse> {
    return structuredClone(mockStore.modelHealth);
  },

  async testModel(input: ModelTestRequest): Promise<ModelTestResponse> {
    const now = new Date().toISOString();
    const entry = mockStore.modelHealth.models.find(
      (m) => m.provider === input.provider && m.model === input.model,
    );
    const isRetired = entry?.status === 'retired';
    const probe = {
      structuredOutputOk: !isRetired,
      citationOk: !isRetired,
      injectionResistOk: !isRetired,
      verified: !isRetired,
      latencyMs: isRetired ? 0 : 412,
      error: isRetired ? 'Model returned HTTP 410 Gone during probe.' : null,
      verifiedAt: now,
    };
    if (entry) {
      entry.probeResult = probe;
      entry.lastCheckedAt = now;
      entry.lastLatencyMs = probe.latencyMs;
      if (!isRetired) {
        entry.status = 'active';
        entry.lastStatusCode = 200;
        entry.lastError = null;
      }
    }
    return {
      provider: input.provider,
      model: input.model,
      probe,
      entry: entry ? structuredClone(entry) : null,
    };
  },

  async overrideModel(
    input: ModelOverrideRequest,
    actorEmail: string,
  ): Promise<ModelHealthResponse> {
    const now = new Date().toISOString();
    const previous = mockStore.modelHealth.overrides[input.role];
    if (input.provider && input.model) {
      mockStore.modelHealth.overrides[input.role] = {
        provider: input.provider,
        model: input.model,
        reason: input.reason,
        updatedAt: now,
      };
      for (const m of mockStore.modelHealth.models) {
        m.manualOverrideRoles = m.manualOverrideRoles.filter((r) => r !== input.role);
        if (m.provider === input.provider && m.model === input.model) {
          m.manualOverrideRoles.push(input.role);
        }
      }
      const fallbackPrev = mockStore.modelHealth.roleLists[input.role]?.[0];
      mockStore.modelHealth.recentSwitches.unshift({
        id: makeId('sw-mock'),
        role: input.role,
        fromProvider: previous?.provider ?? fallbackPrev?.provider ?? input.provider,
        fromModel: previous?.model ?? fallbackPrev?.model ?? input.model,
        toProvider: input.provider,
        toModel: input.model,
        reason: 'manual_override',
        statusCode: null,
        detail: input.reason || `Manual override set by ${actorEmail}`,
        timestamp: now,
      });
    } else {
      delete mockStore.modelHealth.overrides[input.role];
      for (const m of mockStore.modelHealth.models) {
        m.manualOverrideRoles = m.manualOverrideRoles.filter((r) => r !== input.role);
      }
    }
    return structuredClone(mockStore.modelHealth);
  },

  async syncModelCatalog(): Promise<ModelHealthResponse> {
    mockStore.modelHealth.catalogLastSyncedAt = new Date().toISOString();
    return structuredClone(mockStore.modelHealth);
  },

  async listIncidentFeedback(incidentId: string): Promise<RootCauseFeedbackListResponse> {
    const items = mockStore.feedback
      .filter((f) => f.incidentId === incidentId)
      .map((f) => structuredClone(f));
    return { items };
  },

  async submitIncidentFeedback(
    incidentId: string,
    input: SubmitRootCauseFeedbackRequest,
    actorEmail: string,
  ): Promise<RootCauseFeedback> {
    const incident = mockStore.incidents.find((i) => i.id === incidentId);
    const now = new Date().toISOString();
    const created: RootCauseFeedback = {
      id: makeId('fb-mock'),
      orgId: mockStore.organization.id,
      incidentId,
      verdict: input.verdict,
      predictedRootCause: incident?.rootCause ?? null,
      actualRootCause: input.actualRootCause,
      notes: input.notes ?? '',
      submittedBy: actorEmail,
      confirmedForKnowledge: false,
      confirmedBy: null,
      confirmedAt: null,
      knowledgeDocId: null,
      createdAt: now,
      updatedAt: now,
    };
    mockStore.feedback.unshift(created);
    return structuredClone(created);
  },

  async confirmFeedbackKnowledge(
    incidentId: string,
    feedbackId: string,
    actorEmail: string,
  ): Promise<ConfirmFeedbackKnowledgeResponse> {
    const entry = mockStore.feedback.find(
      (f) => f.id === feedbackId && f.incidentId === incidentId,
    );
    if (!entry) {
      throw new ApiClientError('Feedback item not found', {
        code: 'NOT_FOUND',
        status: 404,
        requestId: makeId('req'),
      });
    }
    const now = new Date().toISOString();
    const knowledgeDocId = makeId('kb-fb');
    entry.confirmedForKnowledge = true;
    entry.confirmedBy = actorEmail;
    entry.confirmedAt = now;
    entry.knowledgeDocId = knowledgeDocId;
    entry.updatedAt = now;
    mockStore.knowledgeDocs.unshift({
      id: knowledgeDocId,
      title: `Verified Root Cause: ${entry.incidentId}`,
      kind: 'postmortem',
      sourcePath: `feedback/${entry.id}.md`,
      services: [],
      tags: ['verified-feedback'],
      chunkCount: 1,
      checksum: `sha256-${entry.id}`,
      indexedAt: now,
    });
    return {
      feedback: structuredClone(entry),
      knowledgeDocId,
      chunkCount: 1,
    };
  },
};
