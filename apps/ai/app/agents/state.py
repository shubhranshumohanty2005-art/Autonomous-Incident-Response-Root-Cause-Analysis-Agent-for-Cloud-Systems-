"""Typed state and contracts for the LangGraph multi-agent incident investigator."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import Any, TypedDict

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.contracts import (
    AgentStep,
    Evidence,
    Hypothesis,
    InvestigationVerdict,
    KnowledgeCitation,
    ProposedActionType,
    RiskLevel,
    TimeRange,
)

MAX_INVESTIGATION_STEPS = 12


class ProposedAction(BaseModel):
    """Advisory-only remediation proposal (NEVER executed by apps/ai)."""

    model_config = ConfigDict(populate_by_name=True)

    type: ProposedActionType
    service: str
    risk: RiskLevel
    params: dict[str, Any] = Field(default_factory=dict)
    rationale: str
    rollbackPlan: str
    evidenceIds: list[str] = Field(default_factory=list)


class InvestigationCheckpoint(BaseModel):
    """Snapshot recorded after each stage of the multi-agent graph."""

    stage: str
    stepCount: int = Field(ge=0)
    evidenceCount: int = Field(ge=0)
    hypothesisCount: int = Field(ge=0)
    failedAgents: list[str] = Field(default_factory=list)
    timestamp: datetime


class InvestigationInput(BaseModel):
    """Input payload for running an isolated, tenant-scoped investigation.

    Uses ``extra='forbid'`` so schema mismatches (e.g. camelCase metric keys)
    fail fast with HTTP 422 instead of silently falling back.
    """

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    orgId: str = Field(min_length=1, max_length=128)
    incidentId: str = Field(min_length=1, max_length=128)
    title: str = Field(min_length=1, max_length=300)
    services: list[str] = Field(min_length=1)
    timeRange: TimeRange
    allowCloudLlm: bool = False
    customRedactionPatterns: list[str] = Field(default_factory=list)
    serviceDependencies: dict[str, list[str]] = Field(default_factory=dict)
    alerts: list[dict[str, Any]] = Field(default_factory=list)
    deployments: list[dict[str, Any]] = Field(default_factory=list)
    logs: dict[str, list[str]] = Field(default_factory=dict)
    metrics: dict[str, dict[str, float]] = Field(default_factory=dict)
    traces: dict[str, list[dict[str, Any]]] = Field(default_factory=dict)
    missingSignals: list[str] = Field(default_factory=list)
    tokenBudget: int = Field(default=32_000, ge=500, le=200_000)
    minConfidence: float = Field(default=0.45, ge=0.0, le=1.0)
    maxSteps: int = Field(default=MAX_INVESTIGATION_STEPS, ge=1, le=MAX_INVESTIGATION_STEPS)
    agentTimeoutSeconds: float = Field(default=15.0, gt=0.0, le=60.0)


class InvestigationResult(BaseModel):
    """Structured final result emitted by the investigator graph."""

    model_config = ConfigDict(populate_by_name=True)

    orgId: str
    incidentId: str
    verdict: InvestigationVerdict = "inconclusive"
    rootCause: str | None = None
    confidence: float = Field(ge=0.0, le=1.0)
    inconclusive: bool
    summary: str
    evidence: list[Evidence] = Field(default_factory=list)
    hypotheses: list[Hypothesis] = Field(default_factory=list)
    agentSteps: list[AgentStep] = Field(default_factory=list)
    citations: list[KnowledgeCitation] = Field(default_factory=list)
    proposedAction: ProposedAction | None = None
    checkpoints: list[InvestigationCheckpoint] = Field(default_factory=list)
    failedAgents: list[str] = Field(default_factory=list)
    modelSwitches: list[dict[str, Any]] = Field(default_factory=list)
    totalTokens: int = Field(ge=0)
    stepCount: int = Field(ge=0)


class GraphState(TypedDict, total=False):
    """Internal LangGraph state passed across investigation nodes."""

    inp: InvestigationInput
    plan_summary: str
    evidence: list[Evidence]
    evidence_by_id: dict[str, Evidence]
    service_signals: dict[str, dict[str, Any]]
    trace_edges: list[tuple[str, str]]
    citations: list[KnowledgeCitation]
    hypotheses: list[Hypothesis]
    critic_summary: str
    verdict: InvestigationVerdict
    inconclusive: bool
    root_cause: str | None
    confidence: float
    proposed_action: ProposedAction | None
    summary: str
    steps: list[AgentStep]
    checkpoints: list[InvestigationCheckpoint]
    failed_agents: list[str]
    total_tokens: int
    step_count: int
    extra_meta: Mapping[str, Any]
