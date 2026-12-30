import type {
  AgentName,
  KnowledgeCitation,
  LlmProvider,
  ModelHealthResponse,
  ModelOverrideRequest,
  ModelSwitchEvent,
  ModelTestRequest,
  ModelTestResponse,
  RiskLevel,
} from '@opspilot/shared';
import {
  ModelHealthResponseSchema,
  ModelTestResponseSchema,
} from '@opspilot/shared';
import { trusted } from 'mongoose';
import type { Logger } from 'pino';
import type { AppEnv } from '../../config/env.js';
import { redactDataForOrg, redactTextForOrg } from '../../lib/redaction.js';
import type { SocketEmitter } from '../../sockets/emitter.js';
import { ActionModel } from '../actions/model.js';
import { AgentStepModel, toAgentStepDto } from '../agentsteps/model.js';
import { AlertModel } from '../alerts/model.js';
import { recordAudit } from '../audit/service.js';
import { DeploymentModel } from '../deployments/model.js';
import { EvidenceModel } from '../evidence/model.js';
import { HypothesisModel } from '../hypotheses/model.js';
import { IncidentModel, toIncidentDto } from '../incidents/model.js';
import type { NotificationService } from '../notifications/service.js';
import { OrganizationModel } from '../organizations/model.js';
import { PostmortemModel } from '../postmortems/model.js';
import { ServiceModel } from '../services/model.js';

export type InvestigationVerdict = 'fault' | 'no_incident' | 'inconclusive';
export type ProposedActionType = 'restart' | 'rollback' | 'scale' | 'feature_flag' | 'none';

/**
 * Exact allow-listed Prometheus snake_case template keys matching `apps/ai/app/tools/prometheus.py`.
 */
const PROMETHEUS_TEMPLATES: Record<string, (svc: string) => string> = {
  error_rate: (s) =>
    `sum(rate(http_requests_total{service="${s}",status=~"5.."}[5m])) / clamp_min(sum(rate(http_requests_total{service="${s}"}[5m])), 0.001)`,
  latency_p95: (s) =>
    `histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket{service="${s}"}[5m])) by (le))`,
  request_rate: (s) => `sum(rate(http_requests_total{service="${s}"}[5m]))`,
  cpu_usage: (s) => `avg(rate(process_cpu_seconds_total{service="${s}"}[5m]))`,
  memory_rss: (s) => `avg(process_resident_memory_bytes{service="${s}"})`,
  db_query_p95: (s) =>
    `histogram_quantile(0.95, sum(rate(db_client_operation_duration_seconds_bucket{service="${s}"}[5m])) by (le))`,
  pod_restarts: (s) => `sum(increase(demo_restarts_total{service="${s}"}[15m]))`,
};

const SAFE_SERVICE_RE = /^[a-z0-9-]+$/;

export interface InvestigationInputPayload {
  orgId: string;
  incidentId: string;
  title: string;
  services: string[];
  timeRange: { start: string; end: string };
  allowCloudLlm: boolean;
  customRedactionPatterns: string[];
  serviceDependencies: Record<string, string[]>;
  alerts: Array<Record<string, unknown>>;
  deployments: Array<Record<string, unknown>>;
  logs: Record<string, string[]>;
  metrics: Record<string, Record<string, number>>;
  traces: Record<string, Array<Record<string, unknown>>>;
  missingSignals: string[];
}

export interface AiInvestigateResponse {
  verdict?: InvestigationVerdict;
  inconclusive: boolean;
  rootCause?: string | null;
  confidence?: number | null;
  summary?: string;
  evidence?: Array<{
    type: 'log' | 'metric' | 'trace' | 'deploy' | 'git_diff' | 'runbook' | 'postmortem' | 'anomaly';
    query: string;
    excerpt: string;
    sourceRef: string;
    service?: string;
    chunkId?: string;
    timeRange?: { start: string; end: string };
  }>;
  hypotheses?: Array<{
    culprit: string;
    summary: string;
    score: number;
    rank: number;
    scoreBreakdown: {
      anomalyStrength: number;
      onsetOrder: number;
      graphPosition: number;
      deployProximity: number;
      logNovelty: number;
      similarIncident: number;
    };
    evidenceIds: string[];
    counterEvidenceIds?: string[];
    criticStatus?: 'pending' | 'supported' | 'weak' | 'rejected';
    criticNote?: string;
  }>;
  agentSteps?: Array<{
    agent: AgentName;
    provider: LlmProvider;
    model: string;
    tool?: string | null;
    outputSummary: string;
    tokens: number;
    promptTokens?: number;
    completionTokens?: number;
    latencyMs: number;
    status: 'queued' | 'running' | 'succeeded' | 'failed' | 'skipped' | 'timed_out';
    errorMessage?: string;
    stepIndex: number;
    startedAt?: string;
    finishedAt?: string | null;
  }>;
  proposedAction?: {
    type: ProposedActionType;
    risk: RiskLevel;
    params: Record<string, unknown>;
    service?: string;
    rationale?: string;
    rollbackPlan?: string;
    evidenceIds?: string[];
  } | null;
  modelSwitches?: ModelSwitchEvent[];
}

export interface AiKnowledgeIngestResponse {
  docId?: string;
  chunkCount: number;
  orgId?: string;
}

export type AiRequestResult<T> =
  | { ok: true; data: T }
  | { ok: false; status?: number; message: string };

export interface AiChatResponse {
  reply: string;
  citations: KnowledgeCitation[];
  evidenceIds: string[];
  provider?: LlmProvider;
  model?: string;
  tokens?: number;
}

export interface AiPostmortemResponse {
  title: string;
  summary: string;
  impact: string;
  rootCause: string;
  timeline?: Array<{ timestamp: string; event: string; source?: string }>;
  actionsTaken?: string[];
  lessonsLearned?: string[];
}

export type AiBridgeEnv = Pick<AppEnv, 'AI_SERVICE_URL' | 'INTERNAL_SERVICE_TOKEN'> &
  Partial<Pick<AppEnv, 'PROMETHEUS_URL' | 'LOKI_URL' | 'TEMPO_URL'>>;

export class AiServiceBridge {
  constructor(
    private readonly env: AiBridgeEnv,
    private readonly socketEmitter?: SocketEmitter,
    private readonly logger?: Logger,
    private readonly notificationService?: NotificationService,
  ) {}

  private async requestJson<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: Record<string, unknown>,
    options: { timeoutMs?: number; requestId?: string } = {},
  ): Promise<AiRequestResult<T>> {
    const endpoint = `${this.env.AI_SERVICE_URL.replace(/\/$/, '')}${path}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 15_000);

    try {
      const response = await fetch(endpoint, {
        method,
        headers: {
          ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
          Authorization: `Bearer ${this.env.INTERNAL_SERVICE_TOKEN}`,
          ...(options.requestId ? { 'X-Request-Id': options.requestId } : {}),
        },
        ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
        signal: controller.signal,
      });

      if (!response.ok) {
        this.logger?.warn({ status: response.status, endpoint }, 'AI service returned non-OK status');
        return {
          ok: false,
          status: response.status,
          message: `AI service returned HTTP ${response.status}`,
        };
      }
      return { ok: true, data: (await response.json()) as T };
    } catch (err) {
      this.logger?.warn({ err, endpoint }, 'AI service call unavailable');
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'AI service unreachable',
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  private async postJson<T>(
    path: string,
    body: Record<string, unknown>,
    options: { timeoutMs?: number; requestId?: string } = {},
  ): Promise<T | null> {
    const res = await this.requestJson<T>('POST', path, body, options);
    return res.ok ? res.data : null;
  }

  private async getOrgAiSettings(
    orgId: string,
  ): Promise<{ allowCloudLlm: boolean; customRedactionPatterns: string[] }> {
    try {
      const org = await OrganizationModel.findOne({ slug: orgId })
        .select({ allowCloudLlm: 1, customRedactionPatterns: 1 })
        .lean();
      return {
        allowCloudLlm: Boolean(org?.allowCloudLlm),
        customRedactionPatterns: Array.isArray(org?.customRedactionPatterns)
          ? org.customRedactionPatterns
          : [],
      };
    } catch {
      return { allowCloudLlm: false, customRedactionPatterns: [] };
    }
  }

  private async fetchPrometheusMetrics(
    services: string[],
    endTime: Date,
  ): Promise<{ metrics: Record<string, Record<string, number>>; ok: boolean }> {
    const baseUrl = this.env.PROMETHEUS_URL?.replace(/\/$/, '');
    if (!baseUrl) return { metrics: {}, ok: false };

    const metrics: Record<string, Record<string, number>> = {};
    let anySample = false;
    const evalTimeSec = Math.floor(endTime.getTime() / 1000);

    for (const svc of services) {
      if (!SAFE_SERVICE_RE.test(svc)) continue;
      const svcMetrics: Record<string, number> = {};
      for (const [key, buildQuery] of Object.entries(PROMETHEUS_TEMPLATES)) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3_000);
        try {
          const query = encodeURIComponent(buildQuery(svc));
          const res = await fetch(
            `${baseUrl}/api/v1/query?query=${query}&time=${evalTimeSec}`,
            { signal: controller.signal },
          );
          if (!res.ok) continue;
          const body = (await res.json()) as {
            data?: { result?: Array<{ value?: [number, string] }> };
          };
          const rawVal = body.data?.result?.[0]?.value?.[1];
          const num = rawVal !== undefined ? Number(rawVal) : Number.NaN;
          if (Number.isFinite(num)) {
            svcMetrics[key] = num;
            anySample = true;
          }
        } catch {
          // Ignore individual metric query error; tracked via ok flag below
        } finally {
          clearTimeout(timer);
        }
      }
      if (Object.keys(svcMetrics).length > 0) {
        metrics[svc] = svcMetrics;
      }
    }

    return { metrics, ok: anySample };
  }

  private async fetchLokiLogs(
    orgId: string,
    services: string[],
    startTime: Date,
    endTime: Date,
  ): Promise<{ logs: Record<string, string[]>; ok: boolean }> {
    const baseUrl = this.env.LOKI_URL?.replace(/\/$/, '');
    if (!baseUrl) return { logs: {}, ok: false };

    const logs: Record<string, string[]> = {};
    let anyReachable = false;
    const startNs = `${startTime.getTime()}000000`;
    const endNs = `${endTime.getTime()}000000`;

    for (const svc of services) {
      if (!SAFE_SERVICE_RE.test(svc)) continue;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3_000);
      try {
        const query = encodeURIComponent(`{service="${svc}"}`);
        const res = await fetch(
          `${baseUrl}/loki/api/v1/query_range?query=${query}&start=${startNs}&end=${endNs}&limit=50`,
          { signal: controller.signal },
        );
        if (!res.ok) continue;
        anyReachable = true;
        const body = (await res.json()) as {
          data?: { result?: Array<{ values?: Array<[string, string]> }> };
        };
        const lines: string[] = [];
        for (const stream of body.data?.result ?? []) {
          for (const [, line] of stream.values ?? []) {
            lines.push(await redactTextForOrg(orgId, line));
            if (lines.length >= 50) break;
          }
          if (lines.length >= 50) break;
        }
        if (lines.length > 0) {
          logs[svc] = lines;
        }
      } catch {
        // Tracked via ok flag
      } finally {
        clearTimeout(timer);
      }
    }

    return { logs, ok: anyReachable };
  }

  private async fetchTempoTraces(
    services: string[],
    startTime: Date,
    endTime: Date,
  ): Promise<{ traces: Record<string, Array<Record<string, unknown>>>; ok: boolean }> {
    const baseUrl = this.env.TEMPO_URL?.replace(/\/$/, '');
    if (!baseUrl) return { traces: {}, ok: false };

    const traces: Record<string, Array<Record<string, unknown>>> = {};
    let anyReachable = false;
    const startSec = Math.floor(startTime.getTime() / 1000);
    const endSec = Math.floor(endTime.getTime() / 1000);

    for (const svc of services) {
      if (!SAFE_SERVICE_RE.test(svc)) continue;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3_000);
      try {
        const query = encodeURIComponent(`{resource.service.name="${svc}"}`);
        const res = await fetch(
          `${baseUrl}/api/search?q=${query}&start=${startSec}&end=${endSec}&limit=20`,
          { signal: controller.signal },
        );
        if (!res.ok) continue;
        anyReachable = true;
        const body = (await res.json()) as {
          traces?: Array<{
            traceID?: string;
            rootServiceName?: string;
            durationMs?: number;
            error?: boolean;
            edges?: Array<[string, string]>;
          }>;
        };
        const items = (body.traces ?? []).slice(0, 20).map((t) => ({
          traceId: String(t.traceID ?? ''),
          rootService: String(t.rootServiceName ?? svc),
          durationMs: Number(t.durationMs ?? 0),
          error: Boolean(t.error),
          edges: Array.isArray(t.edges) ? t.edges : [],
        }));
        if (items.length > 0) {
          traces[svc] = items;
        }
      } catch {
        // Tracked via ok flag
      } finally {
        clearTimeout(timer);
      }
    }

    return { traces, ok: anyReachable };
  }

  /**
   * Builds a strict `InvestigationInput` payload (`extra='forbid'`) matching `apps/ai`.
   * NEVER sends forbidden camelCase fields (`severity`, `startedAt`, etc.) and honestly
   * records any unavailable telemetry backends in `missingSignals`.
   */
  public async buildInvestigationInput(params: {
    orgId: string;
    incidentId: string;
    title: string;
    services: string[];
    startedAt: Date;
    resolvedAt?: Date | null;
  }): Promise<InvestigationInputPayload> {
    const windowEnd = params.resolvedAt ?? new Date();
    const windowStart = new Date(
      Math.min(params.startedAt.getTime(), windowEnd.getTime() - 60_000) - 30 * 60 * 1000,
    );

    const [orgSettings, serviceDocs, alertDocs, deployDocs, promRes, lokiRes, tempoRes] =
      await Promise.all([
        this.getOrgAiSettings(params.orgId),
        ServiceModel.find({ orgId: params.orgId }).select({ name: 1, dependencies: 1 }).lean(),
        AlertModel.find({ orgId: params.orgId, incidentId: params.incidentId })
          .sort({ startsAt: 1 })
          .lean(),
        DeploymentModel.find({
          orgId: params.orgId,
          service: trusted({ $in: params.services }),
          deployedAt: trusted({ $gte: windowStart, $lte: windowEnd }),
        })
          .sort({ deployedAt: -1 })
          .lean(),
        this.fetchPrometheusMetrics(params.services, windowEnd),
        this.fetchLokiLogs(params.orgId, params.services, windowStart, windowEnd),
        this.fetchTempoTraces(params.services, windowStart, windowEnd),
      ]);

    const serviceDependencies: Record<string, string[]> = {};
    for (const svc of serviceDocs) {
      serviceDependencies[svc.name] = [...(svc.dependencies ?? [])];
    }

    const alerts: Array<Record<string, unknown>> = [];
    for (const a of alertDocs) {
      const safe = await redactDataForOrg(params.orgId, {
        id: a._id.toString(),
        fingerprint: a.fingerprint,
        service: a.service,
        signal: a.signal,
        severity: a.severity,
        category: a.category,
        value: a.value,
        ...(a.threshold != null ? { threshold: a.threshold } : {}),
        ...(a.summary != null ? { summary: a.summary } : {}),
        startsAt: new Date(a.startsAt).toISOString(),
      });
      alerts.push(safe);
    }

    const deployments: Array<Record<string, unknown>> = [];
    for (const d of deployDocs) {
      const safe = await redactDataForOrg(params.orgId, {
        service: d.service,
        commitSha: d.commitSha,
        previousSha: d.previousSha ?? null,
        author: d.author,
        diffSummary: d.diffSummary,
        status: d.status,
        deployedAt: new Date(d.deployedAt).toISOString(),
        ...(d.version != null ? { version: d.version } : {}),
      });
      deployments.push(safe);
    }

    const missingSignals: string[] = [];
    if (!promRes.ok) missingSignals.push('metrics');
    if (!lokiRes.ok) missingSignals.push('logs');
    if (!tempoRes.ok) missingSignals.push('traces');

    return {
      orgId: params.orgId,
      incidentId: params.incidentId,
      title: await redactTextForOrg(params.orgId, params.title),
      services: [...params.services],
      timeRange: {
        start: windowStart.toISOString(),
        end: windowEnd.toISOString(),
      },
      allowCloudLlm: orgSettings.allowCloudLlm,
      customRedactionPatterns: orgSettings.customRedactionPatterns,
      serviceDependencies,
      alerts,
      deployments,
      logs: lokiRes.logs,
      metrics: promRes.metrics,
      traces: tempoRes.traces,
      missingSignals,
    };
  }

  /**
   * Calls `/internal/investigate`, persists redacted evidence/hypotheses/steps scoped by `orgId`,
   * updates the incident respecting Step-0 `verdict` (`fault` | `no_incident` | `inconclusive`),
   * and broadcasts typed Socket.IO events to `org:${orgId}` rooms.
   */
  public async runInvestigation(params: {
    orgId: string;
    incidentId: string;
    requestId?: string;
  }): Promise<AiInvestigateResponse | null> {
    const incident = await IncidentModel.findOne({ _id: params.incidentId, orgId: params.orgId });
    if (!incident) return null;

    const inputPayload = await this.buildInvestigationInput({
      orgId: params.orgId,
      incidentId: params.incidentId,
      title: incident.title,
      services: incident.services,
      startedAt: incident.startedAt,
      resolvedAt: incident.resolvedAt,
    });

    const result = await this.postJson<AiInvestigateResponse>(
      '/internal/investigate',
      inputPayload as unknown as Record<string, unknown>,
      { timeoutMs: 90_000, requestId: params.requestId },
    );

    if (!result) return null;

    const now = new Date();
    const evidenceIdList: string[] = [];

    for (const ev of result.evidence ?? []) {
      const safeEv = await redactDataForOrg(params.orgId, ev);
      const doc = await EvidenceModel.create({
        orgId: params.orgId,
        incidentId: params.incidentId,
        type: safeEv.type,
        query: safeEv.query,
        excerpt: safeEv.excerpt,
        timeRange: {
          start: safeEv.timeRange?.start ? new Date(safeEv.timeRange.start) : incident.startedAt,
          end: safeEv.timeRange?.end ? new Date(safeEv.timeRange.end) : now,
        },
        sourceRef: safeEv.sourceRef,
        service: safeEv.service,
        chunkId: safeEv.chunkId,
        untrusted: true,
      });
      evidenceIdList.push(doc._id.toString());
    }

    for (const hyp of result.hypotheses ?? []) {
      const safeHyp = await redactDataForOrg(params.orgId, hyp);
      await HypothesisModel.create({
        orgId: params.orgId,
        incidentId: params.incidentId,
        culprit: safeHyp.culprit,
        summary: safeHyp.summary,
        score: safeHyp.score,
        rank: safeHyp.rank,
        scoreBreakdown: safeHyp.scoreBreakdown,
        evidenceIds: safeHyp.evidenceIds.length > 0 ? safeHyp.evidenceIds : evidenceIdList.slice(0, 3),
        counterEvidenceIds: safeHyp.counterEvidenceIds ?? [],
        criticStatus: safeHyp.criticStatus ?? 'pending',
        criticNote: safeHyp.criticNote,
      });
    }

    for (const step of result.agentSteps ?? []) {
      const safeStep = await redactDataForOrg(params.orgId, step);
      const doc = await AgentStepModel.create({
        orgId: params.orgId,
        incidentId: params.incidentId,
        agent: safeStep.agent,
        provider: safeStep.provider,
        model: safeStep.model,
        tool: safeStep.tool ?? null,
        outputSummary: safeStep.outputSummary,
        tokens: safeStep.tokens,
        promptTokens: safeStep.promptTokens,
        completionTokens: safeStep.completionTokens,
        latencyMs: safeStep.latencyMs,
        status: safeStep.status,
        errorMessage: safeStep.errorMessage,
        stepIndex: safeStep.stepIndex,
        startedAt: safeStep.startedAt ? new Date(safeStep.startedAt) : now,
        finishedAt: safeStep.finishedAt ? new Date(safeStep.finishedAt) : now,
      });
      this.socketEmitter?.emitAgentStep(toAgentStepDto(doc), params.orgId);
    }

    const previousStatus = incident.status;
    const verdict: InvestigationVerdict =
      result.verdict ?? (result.inconclusive ? 'inconclusive' : 'fault');
    const hasExecutableAction = Boolean(
      result.proposedAction && result.proposedAction.type !== 'none',
    );

    if (verdict === 'inconclusive') {
      incident.inconclusive = true;
      incident.status = 'inconclusive';
    } else if (verdict === 'no_incident') {
      incident.inconclusive = false;
      incident.rootCause = null;
      incident.status = 'resolved';
      incident.resolvedAt = incident.resolvedAt ?? now;
    } else {
      incident.inconclusive = false;
      incident.status = hasExecutableAction ? 'awaiting_approval' : 'investigating';
    }

    if (verdict !== 'no_incident') {
      incident.rootCause = result.rootCause
        ? await redactTextForOrg(params.orgId, result.rootCause)
        : incident.rootCause;
    }
    incident.confidence = result.confidence ?? incident.confidence;
    if (result.summary) {
      incident.summary = await redactTextForOrg(params.orgId, result.summary);
    }
    await incident.save();

    for (const sw of result.modelSwitches ?? []) {
      const safeSw = await redactDataForOrg(params.orgId, sw);
      await recordAudit(
        {
          orgId: params.orgId,
          actorId: 'ai-router',
          actorRole: 'system',
          eventType: 'model.failover.switched',
          resourceType: 'model',
          resourceId: `${safeSw.role}:${safeSw.toProvider}:${safeSw.toModel}`,
          outcome: 'succeeded',
          requestId: params.requestId,
          metadata: {
            incidentId: params.incidentId,
            switchId: safeSw.id,
            role: safeSw.role,
            fromProvider: safeSw.fromProvider,
            fromModel: safeSw.fromModel,
            toProvider: safeSw.toProvider,
            toModel: safeSw.toModel,
            reason: safeSw.reason,
            statusCode: safeSw.statusCode ?? null,
            detail: safeSw.detail ?? null,
            timestamp: safeSw.timestamp,
          },
        },
        this.logger,
      );

      await this.notificationService?.notifyModelSwitch({
        orgId: params.orgId,
        role: safeSw.role,
        fromProvider: safeSw.fromProvider,
        fromModel: safeSw.fromModel,
        toProvider: safeSw.toProvider,
        toModel: safeSw.toModel,
        reason: safeSw.reason,
        statusCode: safeSw.statusCode ?? null,
        detail: safeSw.detail,
        incidentId: params.incidentId,
      });
    }

    this.socketEmitter?.emitIncidentUpdated(toIncidentDto(incident), previousStatus, params.orgId);
    return result;
  }

  public async getModelHealth(requestId?: string): Promise<AiRequestResult<ModelHealthResponse>> {
    const res = await this.requestJson<unknown>('GET', '/internal/models/health', undefined, {
      timeoutMs: 10_000,
      requestId,
    });
    if (!res.ok) return res;
    const parsed = ModelHealthResponseSchema.safeParse(res.data);
    if (!parsed.success) {
      return { ok: false, message: 'Invalid model health payload returned by AI service' };
    }
    return { ok: true, data: parsed.data };
  }

  public async testModel(
    payload: ModelTestRequest,
    requestId?: string,
  ): Promise<AiRequestResult<ModelTestResponse>> {
    const res = await this.requestJson<unknown>(
      'POST',
      '/internal/models/test',
      payload as unknown as Record<string, unknown>,
      { timeoutMs: 30_000, requestId },
    );
    if (!res.ok) return res;
    const parsed = ModelTestResponseSchema.safeParse(res.data);
    if (!parsed.success) {
      return { ok: false, message: 'Invalid model test payload returned by AI service' };
    }
    return { ok: true, data: parsed.data };
  }

  public async overrideModel(
    payload: ModelOverrideRequest,
    requestId?: string,
  ): Promise<AiRequestResult<Record<string, unknown>>> {
    return this.requestJson<Record<string, unknown>>(
      'POST',
      '/internal/models/override',
      payload as unknown as Record<string, unknown>,
      { timeoutMs: 10_000, requestId },
    );
  }

  public async syncModelCatalog(requestId?: string): Promise<AiRequestResult<Record<string, unknown>>> {
    return this.requestJson<Record<string, unknown>>(
      'POST',
      '/internal/models/sync',
      {},
      { timeoutMs: 25_000, requestId },
    );
  }

  public async ingestKnowledge(params: {
    orgId: string;
    docId: string;
    title: string;
    service?: string;
    kind: 'runbook' | 'postmortem' | 'architecture' | 'play_notes';
    tags: string[];
    content: string;
    requestId?: string;
  }): Promise<AiRequestResult<AiKnowledgeIngestResponse>> {
    const safeTitle = await redactTextForOrg(params.orgId, params.title);
    const safeContent = await redactTextForOrg(params.orgId, params.content);
    return this.requestJson<AiKnowledgeIngestResponse>(
      'POST',
      '/internal/knowledge/ingest',
      {
        orgId: params.orgId,
        docId: params.docId,
        title: safeTitle,
        ...(params.service ? { service: params.service } : {}),
        kind: params.kind,
        tags: params.tags,
        content: safeContent,
      },
      { timeoutMs: 20_000, requestId: params.requestId },
    );
  }

  /** Proxies read-only knowledge search to AI service with mandatory server-side `orgId`. */
  public async searchKnowledge(params: {
    orgId: string;
    query: string;
    service?: string;
    topK: number;
    requestId?: string;
  }): Promise<{ query: string; citations: KnowledgeCitation[]; noRelevantMatch: boolean }> {
    const safeQuery = await redactTextForOrg(params.orgId, params.query);
    const data = await this.postJson<{
      query: string;
      citations: KnowledgeCitation[];
      noRelevantMatch: boolean;
    }>(
      '/internal/knowledge/search',
      {
        orgId: params.orgId,
        query: safeQuery,
        ...(params.service ? { service: params.service } : {}),
        topK: params.topK,
      },
      { timeoutMs: 5_000, requestId: params.requestId },
    );
    if (!data) {
      return { query: safeQuery, citations: [], noRelevantMatch: true };
    }
    return data;
  }

  /** Proxies timezone-aware read-only chat to AI service with server-injected `orgId`. */
  public async sendChat(params: {
    orgId: string;
    sessionId: string;
    incidentId?: string | null;
    message: string;
    timezone: string;
    requestId?: string;
  }): Promise<AiChatResponse | null> {
    const orgSettings = await this.getOrgAiSettings(params.orgId);
    const safeMessage = await redactTextForOrg(params.orgId, params.message);
    return this.postJson<AiChatResponse>(
      '/internal/chat',
      {
        orgId: params.orgId,
        sessionId: params.sessionId,
        incidentId: params.incidentId ?? null,
        message: safeMessage,
        timezone: params.timezone,
        allowCloudLlm: orgSettings.allowCloudLlm,
        customRedactionPatterns: orgSettings.customRedactionPatterns,
      },
      { timeoutMs: 15_000, requestId: params.requestId },
    );
  }

  /** Requests a draft blameless postmortem from stored incident facts and persists it safely. */
  public async generatePostmortemDraft(params: {
    orgId: string;
    incidentId: string;
    timezone?: string;
    requestId?: string;
  }): Promise<string | null> {
    const incident = await IncidentModel.findOne({ _id: params.incidentId, orgId: params.orgId });
    if (!incident) return null;

    const [orgSettings, evidenceDocs, alertDocs, actionDocs] = await Promise.all([
      this.getOrgAiSettings(params.orgId),
      EvidenceModel.find({ orgId: params.orgId, incidentId: params.incidentId })
        .select({ _id: 1 })
        .lean(),
      AlertModel.find({ orgId: params.orgId, incidentId: params.incidentId })
        .sort({ startsAt: 1 })
        .lean(),
      ActionModel.find({ orgId: params.orgId, incidentId: params.incidentId })
        .sort({ createdAt: 1 })
        .lean(),
    ]);

    const timeline = await Promise.all(
      alertDocs.map(async (a) => ({
        timestamp: new Date(a.startsAt).toISOString(),
        event: await redactTextForOrg(
          params.orgId,
          `${a.service}: ${a.category} (${a.signal}) value=${a.value}`,
        ),
        source: a.fingerprint,
      })),
    );
    const actionsTaken = actionDocs.map(
      (a) => `${a.type} (${a.status})${a.verificationSummary ? `: ${a.verificationSummary}` : ''}`,
    );

    const data = await this.postJson<AiPostmortemResponse>(
      '/internal/postmortem/generate',
      {
        orgId: params.orgId,
        incidentId: params.incidentId,
        title: await redactTextForOrg(params.orgId, incident.title),
        impact: `${incident.severity} severity incident affecting ${incident.services.join(', ')}`,
        rootCause: incident.rootCause
          ? await redactTextForOrg(params.orgId, incident.rootCause)
          : null,
        summaryFacts: incident.summary
          ? await redactTextForOrg(params.orgId, incident.summary)
          : null,
        timeline,
        evidenceIds: evidenceDocs.map((e) => e._id.toString()),
        actionsTaken,
        timezone: params.timezone ?? 'UTC',
        allowCloudLlm: orgSettings.allowCloudLlm,
        customRedactionPatterns: orgSettings.customRedactionPatterns,
      },
      { timeoutMs: 20_000, requestId: params.requestId },
    );
    if (!data) return null;

    const safe = await redactDataForOrg(params.orgId, data);
    const doc = await PostmortemModel.findOneAndUpdate(
      { orgId: params.orgId, incidentId: params.incidentId },
      {
        $setOnInsert: {
          orgId: params.orgId,
          incidentId: params.incidentId,
          title: safe.title,
          summary: safe.summary,
          impact: safe.impact,
          rootCause: safe.rootCause,
          timeline: (safe.timeline ?? []).map((t) => ({
            timestamp: new Date(t.timestamp),
            event: t.event,
            source: t.source,
          })),
          actionsTaken: safe.actionsTaken ?? [],
          lessonsLearned: safe.lessonsLearned ?? [],
          status: 'draft',
        },
      },
      { upsert: true, returnDocument: 'after' },
    );

    return doc._id.toString();
  }
}
