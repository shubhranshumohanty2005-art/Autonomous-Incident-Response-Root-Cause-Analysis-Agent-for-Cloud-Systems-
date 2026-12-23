import type {
  AgentName,
  KnowledgeCitation,
  LlmProvider,
  RiskLevel,
} from '@opspilot/shared';
import type { Logger } from 'pino';
import type { AppEnv } from '../../config/env.js';
import { redactDataForOrg, redactTextForOrg } from '../../lib/redaction.js';
import type { SocketEmitter } from '../../sockets/emitter.js';
import { AgentStepModel, toAgentStepDto } from '../agentsteps/model.js';
import { EvidenceModel } from '../evidence/model.js';
import { HypothesisModel } from '../hypotheses/model.js';
import { IncidentModel, toIncidentDto } from '../incidents/model.js';
import { OrganizationModel } from '../organizations/model.js';
import { PostmortemModel } from '../postmortems/model.js';

export interface AiInvestigateResponse {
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
    type: 'restart' | 'rollback' | 'scale' | 'feature_flag';
    risk: RiskLevel;
    params: Record<string, unknown>;
  } | null;
}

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

export class AiServiceBridge {
  constructor(
    private readonly env: Pick<AppEnv, 'AI_SERVICE_URL' | 'INTERNAL_SERVICE_TOKEN'>,
    private readonly socketEmitter?: SocketEmitter,
    private readonly logger?: Logger,
  ) {}

  private async postJson<T>(
    path: string,
    body: Record<string, unknown>,
    options: { timeoutMs?: number; requestId?: string } = {},
  ): Promise<T | null> {
    const endpoint = `${this.env.AI_SERVICE_URL.replace(/\/$/, '')}${path}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 15_000);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.env.INTERNAL_SERVICE_TOKEN}`,
          ...(options.requestId ? { 'X-Request-Id': options.requestId } : {}),
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        this.logger?.warn({ status: response.status, endpoint }, 'AI service returned non-OK status');
        return null;
      }
      return (await response.json()) as T;
    } catch (err) {
      this.logger?.warn({ err, endpoint }, 'AI service call unavailable');
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  private async getAllowCloudLlm(orgId: string): Promise<boolean> {
    try {
      const org = await OrganizationModel.findOne({ slug: orgId })
        .select({ allowCloudLlm: 1 })
        .lean();
      return Boolean(org?.allowCloudLlm);
    } catch {
      return false;
    }
  }

  /**
   * Calls `/internal/investigate`, persists redacted evidence/hypotheses/steps scoped by `orgId`,
   * updates the incident, and broadcasts typed Socket.IO events to `org:${orgId}` rooms.
   */
  public async runInvestigation(params: {
    orgId: string;
    incidentId: string;
    requestId?: string;
  }): Promise<AiInvestigateResponse | null> {
    const incident = await IncidentModel.findOne({ _id: params.incidentId, orgId: params.orgId });
    if (!incident) return null;

    const allowCloudLlm = await this.getAllowCloudLlm(params.orgId);
    const result = await this.postJson<AiInvestigateResponse>(
      '/internal/investigate',
      {
        orgId: params.orgId,
        incidentId: params.incidentId,
        services: incident.services,
        severity: incident.severity,
        title: await redactTextForOrg(params.orgId, incident.title),
        startedAt: incident.startedAt.toISOString(),
        allowCloudLlm,
      },
      { timeoutMs: 30_000, requestId: params.requestId },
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
    incident.inconclusive = Boolean(result.inconclusive);
    incident.rootCause = result.rootCause
      ? await redactTextForOrg(params.orgId, result.rootCause)
      : incident.rootCause;
    incident.confidence = result.confidence ?? incident.confidence;
    if (result.summary) {
      incident.summary = await redactTextForOrg(params.orgId, result.summary);
    }
    incident.status = result.inconclusive
      ? 'inconclusive'
      : result.proposedAction
        ? 'awaiting_approval'
        : 'investigating';
    await incident.save();

    this.socketEmitter?.emitIncidentUpdated(toIncidentDto(incident), previousStatus, params.orgId);
    return result;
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
    const allowCloudLlm = await this.getAllowCloudLlm(params.orgId);
    const safeMessage = await redactTextForOrg(params.orgId, params.message);
    return this.postJson<AiChatResponse>(
      '/internal/chat',
      {
        orgId: params.orgId,
        sessionId: params.sessionId,
        incidentId: params.incidentId ?? null,
        message: safeMessage,
        timezone: params.timezone,
        allowCloudLlm,
      },
      { timeoutMs: 15_000, requestId: params.requestId },
    );
  }

  /** Requests a draft blameless postmortem from stored incident facts and persists it safely. */
  public async generatePostmortemDraft(params: {
    orgId: string;
    incidentId: string;
    requestId?: string;
  }): Promise<string | null> {
    const incident = await IncidentModel.findOne({ _id: params.incidentId, orgId: params.orgId });
    if (!incident) return null;

    const allowCloudLlm = await this.getAllowCloudLlm(params.orgId);
    const data = await this.postJson<AiPostmortemResponse>(
      '/internal/postmortem/generate',
      {
        orgId: params.orgId,
        incidentId: params.incidentId,
        allowCloudLlm,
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
