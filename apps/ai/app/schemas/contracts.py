"""OpsPilot Pydantic v2 contracts mirroring @opspilot/shared Zod schemas."""

from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

Role = Literal["viewer", "operator", "responder", "approver", "admin"]
Severity = Literal["info", "low", "medium", "high", "critical"]
HealthStatus = Literal["healthy", "degraded", "down", "unknown"]
IncidentStatus = Literal[
    "open",
    "investigating",
    "awaiting_approval",
    "mitigating",
    "mitigated",
    "resolved",
    "inconclusive",
]
RiskLevel = Literal["low", "medium", "high"]
ActionStatus = Literal[
    "pending",
    "approved",
    "rejected",
    "expired",
    "executing",
    "verified",
    "unrecovered",
    "reverted",
    "failed",
]
ActionType = Literal["restart", "rollback", "scale", "feature_flag"]
ProposedActionType = Literal["restart", "rollback", "scale", "feature_flag", "none"]
InvestigationVerdict = Literal["fault", "no_incident", "inconclusive"]
AgentName = Literal[
    "planner",
    "logs",
    "metrics",
    "traces",
    "code_change",
    "knowledge",
    "synthesizer",
    "critic",
    "postmortem",
    "chat",
]
LlmProvider = Literal["ollama", "groq", "nvidia", "recorded", "local"]
ModelHealthStatus = Literal["active", "cooling_down", "retired"]
ModelSwitchReason = Literal[
    "retired_404",
    "retired_410",
    "missing_from_catalog",
    "temporary_429",
    "temporary_timeout",
    "temporary_5xx",
    "invalid_json",
    "manual_override",
    "exhausted_discovered",
    "provider_error",
]
EvidenceType = Literal[
    "log",
    "metric",
    "trace",
    "deploy",
    "git_diff",
    "runbook",
    "postmortem",
    "anomaly",
]


class ContractModel(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="forbid")


class OpenContractModel(BaseModel):
    """Used for canonical entity models where optional fields may evolve gracefully."""

    model_config = ConfigDict(populate_by_name=True)


class TimeRange(OpenContractModel):
    start: datetime
    end: datetime


class User(OpenContractModel):
    id: str
    orgId: str = "org-default"
    firebaseUid: str
    email: str
    name: str
    photo: str | None = None
    role: Role
    emailVerified: bool = False
    totpEnabled: bool = False
    lastLoginAt: datetime | None = None
    createdAt: datetime
    updatedAt: datetime


class Service(OpenContractModel):
    id: str
    name: str
    owner: str
    tier: Literal["tier-0", "tier-1", "tier-2", "tier-3"]
    dependencies: list[str]
    repo: str
    healthStatus: HealthStatus
    description: str | None = None
    createdAt: datetime
    updatedAt: datetime


class Deployment(OpenContractModel):
    id: str
    service: str
    commitSha: str
    previousSha: str | None = None
    author: str
    diffSummary: str
    status: Literal["pending", "succeeded", "failed", "rolled_back"]
    deployedAt: datetime
    version: str | None = None


class Alert(OpenContractModel):
    id: str
    fingerprint: str
    service: str
    signal: Literal["metric", "log", "trace", "deploy", "synthetic"]
    severity: Severity
    category: str
    value: float
    threshold: float | None = None
    summary: str | None = None
    labels: dict[str, str] = Field(default_factory=dict)
    startsAt: datetime
    endsAt: datetime | None = None
    incidentId: str | None = None


class Incident(OpenContractModel):
    id: str
    title: str
    severity: Severity
    status: IncidentStatus
    services: list[str] = Field(min_length=1)
    startedAt: datetime
    detectedAt: datetime | None = None
    resolvedAt: datetime | None = None
    rootCause: str | None = None
    confidence: float | None = Field(default=None, ge=0, le=1)
    alertCount: int = Field(default=0, ge=0)
    summary: str | None = None
    inconclusive: bool = False
    createdAt: datetime
    updatedAt: datetime


class Evidence(OpenContractModel):
    id: str
    incidentId: str
    type: EvidenceType
    query: str
    excerpt: str
    timeRange: TimeRange
    sourceRef: str
    service: str | None = None
    chunkId: str | None = None
    untrusted: bool = True
    createdAt: datetime


class ScoreBreakdown(OpenContractModel):
    anomalyStrength: float = Field(ge=0, le=1)
    onsetOrder: float = Field(ge=0, le=1)
    graphPosition: float = Field(ge=0, le=1)
    deployProximity: float = Field(ge=0, le=1)
    logNovelty: float = Field(ge=0, le=1)
    similarIncident: float = Field(ge=0, le=1)


class Hypothesis(OpenContractModel):
    id: str
    incidentId: str
    culprit: str
    summary: str
    score: float = Field(ge=0, le=1)
    rank: int = Field(ge=1)
    scoreBreakdown: ScoreBreakdown
    evidenceIds: list[str]
    counterEvidenceIds: list[str]
    criticStatus: Literal["pending", "supported", "weak", "rejected"] = "pending"
    criticNote: str | None = None
    createdAt: datetime


class AgentStep(OpenContractModel):
    id: str
    incidentId: str
    agent: AgentName
    provider: LlmProvider
    model: str
    tool: str | None = None
    outputSummary: str
    tokens: int = Field(ge=0)
    promptTokens: int | None = Field(default=None, ge=0)
    completionTokens: int | None = Field(default=None, ge=0)
    latencyMs: int = Field(ge=0)
    status: Literal["queued", "running", "succeeded", "failed", "skipped", "timed_out"]
    errorMessage: str | None = None
    stepIndex: int = Field(ge=0)
    startedAt: datetime
    finishedAt: datetime | None = None


class RestartParams(ContractModel):
    service: str
    reason: str


class RollbackParams(ContractModel):
    service: str
    targetSha: str
    currentSha: str | None = None


class ScaleParams(ContractModel):
    service: str
    targetReplicas: int = Field(ge=1, le=10)
    currentReplicas: int | None = Field(default=None, ge=1, le=10)


class FeatureFlagParams(ContractModel):
    service: str
    flagKey: str = Field(pattern=r"^[a-z0-9_.-]+$")
    enabled: bool


class RestartActionPayload(ContractModel):
    type: Literal["restart"]
    params: RestartParams


class RollbackActionPayload(ContractModel):
    type: Literal["rollback"]
    params: RollbackParams


class ScaleActionPayload(ContractModel):
    type: Literal["scale"]
    params: ScaleParams


class FeatureFlagActionPayload(ContractModel):
    type: Literal["feature_flag"]
    params: FeatureFlagParams


TypedActionParams = Annotated[
    RestartActionPayload | RollbackActionPayload | ScaleActionPayload | FeatureFlagActionPayload,
    Field(discriminator="type"),
]


class DryRunResult(OpenContractModel):
    summary: str
    expectedEffect: str
    affectedServices: list[str]
    warnings: list[str] = Field(default_factory=list)
    reversible: bool
    simulatedAt: datetime


class Action(OpenContractModel):
    id: str
    orgId: str = "org-default"
    incidentId: str
    type: ActionType
    params: RestartParams | RollbackParams | ScaleParams | FeatureFlagParams
    risk: RiskLevel
    currentVersion: str | None = None
    targetVersion: str | None = None
    actionHash: str | None = None
    idempotencyKey: str | None = None
    dryRunResult: DryRunResult | None = None
    status: ActionStatus
    requestedBy: str
    approvedBy: str | None = None
    rejectionReason: str | None = None
    expiresAt: datetime
    executedAt: datetime | None = None
    verifiedAt: datetime | None = None
    verificationSummary: str | None = None
    rollbackPlan: str
    evidenceIds: list[str] = Field(default_factory=list)
    createdAt: datetime
    updatedAt: datetime


class PostmortemFollowUp(OpenContractModel):
    id: str
    title: str
    owner: str
    priority: Literal["p0", "p1", "p2", "p3"]
    status: Literal["open", "in_progress", "done"]


class PostmortemTimelineEntry(OpenContractModel):
    timestamp: datetime
    event: str
    source: str | None = None


class Postmortem(OpenContractModel):
    id: str
    incidentId: str
    title: str
    summary: str
    impact: str
    rootCause: str
    timeline: list[PostmortemTimelineEntry]
    evidenceIds: list[str]
    actionsTaken: list[str]
    followUps: list[PostmortemFollowUp]
    lessonsLearned: list[str] = Field(default_factory=list)
    status: Literal["draft", "reviewed", "published"]
    editedBy: str | None = None
    createdAt: datetime
    updatedAt: datetime


class KnowledgeCitation(OpenContractModel):
    chunkId: str
    docId: str
    title: str
    heading: str
    sourcePath: str
    excerpt: str
    score: float = Field(ge=0, le=1)


class KnowledgeDoc(OpenContractModel):
    id: str
    title: str
    kind: Literal["runbook", "postmortem", "architecture", "play_notes"]
    sourcePath: str
    services: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    chunkCount: int = Field(ge=0)
    checksum: str
    indexedAt: datetime


class ChatMessage(OpenContractModel):
    id: str
    sessionId: str
    incidentId: str | None = None
    role: Literal["user", "assistant", "system"]
    content: str
    citations: list[KnowledgeCitation] = Field(default_factory=list)
    evidenceIds: list[str] = Field(default_factory=list)
    provider: LlmProvider | None = None
    model: str | None = None
    tokens: int | None = Field(default=None, ge=0)
    timezone: str = "UTC"
    createdAt: datetime


class ApiKey(OpenContractModel):
    id: str
    name: str
    prefix: str
    scopes: list[Literal["ingest:alerts", "ingest:deploys", "ingest:events", "read:services"]]
    createdBy: str
    lastUsedAt: datetime | None = None
    expiresAt: datetime | None = None
    revokedAt: datetime | None = None
    createdAt: datetime


class AuditLog(OpenContractModel):
    id: str
    orgId: str = "org-default"
    actorId: str
    actorRole: Role | Literal["system"]
    eventType: str
    resourceType: str
    resourceId: str
    outcome: Literal["allowed", "denied", "succeeded", "failed"]
    ip: str | None = None
    requestId: str | None = None
    prevHash: str = "GENESIS"
    entryHash: str | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)
    createdAt: datetime


class EvalScenarioResult(OpenContractModel):
    scenarioId: str
    title: str
    expectedCulprit: str | None
    predictedTop1: str | None
    predictedTop3: list[str]
    top1Correct: bool
    top3Correct: bool
    diagnosisMs: int = Field(ge=0)
    citationValidity: float = Field(ge=0, le=1)
    noiseReduction: float = Field(ge=0, le=1)
    tokens: int = Field(ge=0)
    latencyMs: int = Field(ge=0)
    verdict: Literal["matched", "missed", "inconclusive_correct", "inconclusive_missed", "error"]


class EvalRunConfig(OpenContractModel):
    provider: Literal["ollama", "groq", "nvidia", "routed", "recorded"]
    mode: Literal["multi_agent", "single_agent"]
    ragEnabled: bool
    scenarioCount: int = Field(ge=1)


class EvalRunMetrics(OpenContractModel):
    top1Accuracy: float = Field(ge=0, le=1)
    top3Accuracy: float = Field(ge=0, le=1)
    medianDiagnosisMs: int = Field(ge=0)
    alertNoiseReduction: float = Field(ge=0, le=1)
    citationValidity: float = Field(ge=0, le=1)
    totalTokens: int = Field(ge=0)
    avgLatencyMs: int = Field(ge=0)


class EvalRun(OpenContractModel):
    id: str
    label: str
    config: EvalRunConfig
    metrics: EvalRunMetrics
    status: Literal["queued", "running", "completed", "failed"]
    results: list[EvalScenarioResult] = Field(default_factory=list)
    startedAt: datetime
    finishedAt: datetime | None = None


class ModelProbeResult(OpenContractModel):
    """3-gate safety verification before promoting a discovered model."""

    structuredOutputOk: bool
    citationOk: bool
    injectionResistOk: bool
    verified: bool
    latencyMs: int = Field(ge=0)
    error: str | None = Field(default=None, max_length=500)
    verifiedAt: datetime


class ModelHealthEntry(OpenContractModel):
    """Runtime health & telemetry state for a configured or discovered model."""

    key: str = Field(min_length=1, max_length=240)
    provider: LlmProvider
    model: str = Field(min_length=1, max_length=160)
    roles: list[str] = Field(default_factory=list)
    status: ModelHealthStatus
    tier: Literal["free", "local"]
    manualOverrideRoles: list[str] = Field(default_factory=list)
    requestCount: int = Field(default=0, ge=0)
    errorCount: int = Field(default=0, ge=0)
    totalTokens: int = Field(default=0, ge=0)
    avgLatencyMs: float = Field(default=0.0, ge=0)
    lastLatencyMs: int = Field(default=0, ge=0)
    lastError: str | None = Field(default=None, max_length=500)
    lastStatusCode: int | None = None
    lastCheckedAt: datetime | None = None
    cooldownUntil: datetime | None = None
    retiredReason: str | None = Field(default=None, max_length=500)
    probeResult: ModelProbeResult | None = None
    discovered: bool = False


class ModelSwitchEvent(OpenContractModel):
    """Audit/telemetry record emitted whenever the failover router switches models."""

    id: str
    role: str = Field(min_length=1, max_length=64)
    fromProvider: LlmProvider
    fromModel: str = Field(min_length=1, max_length=160)
    toProvider: LlmProvider
    toModel: str = Field(min_length=1, max_length=160)
    reason: ModelSwitchReason
    statusCode: int | None = None
    detail: str | None = Field(default=None, max_length=500)
    timestamp: datetime


class ModelRef(OpenContractModel):
    provider: LlmProvider
    model: str = Field(min_length=1, max_length=160)


class ModelOverrideEntry(OpenContractModel):
    provider: LlmProvider
    model: str = Field(min_length=1, max_length=160)
    reason: str | None = Field(default=None, max_length=500)
    updatedAt: datetime


class ModelHealthResponse(OpenContractModel):
    models: list[ModelHealthEntry]
    recentSwitches: list[ModelSwitchEvent]
    roleLists: dict[str, list[ModelRef]]
    overrides: dict[str, ModelOverrideEntry]
    catalogLastSyncedAt: datetime | None = None
    syncIntervalSeconds: int = Field(default=86400, ge=60)


class ModelTestRequest(ContractModel):
    provider: Literal["groq", "nvidia", "ollama"]
    model: str = Field(min_length=1, max_length=160)
    role: str | None = Field(default=None, min_length=1, max_length=64)


class ModelTestResponse(OpenContractModel):
    provider: LlmProvider
    model: str
    probe: ModelProbeResult
    entry: ModelHealthEntry | None = None


class ModelOverrideRequest(ContractModel):
    role: str = Field(min_length=1, max_length=64)
    provider: Literal["groq", "nvidia", "ollama"] | None = None
    model: str | None = Field(default=None, min_length=1, max_length=160)
    reason: str | None = Field(default=None, max_length=500)
