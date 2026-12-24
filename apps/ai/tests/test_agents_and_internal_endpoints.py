"""Tests for LangGraph multi-agent investigator, critic, postmortem & FastAPI internal APIs."""

from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.agents import IncidentInvestigator, InvestigationInput, verify_hypotheses
from app.llm import LlmRouter, RecordedAdapter
from app.main import app, bootstrap_knowledge_store
from app.postmortem import PostmortemGenerateInput, generate_draft_postmortem
from app.rag.embed import OfflineTestEmbedder
from app.rag.retrieve import KnowledgeStore
from app.schemas.contracts import Hypothesis, ScoreBreakdown, TimeRange

REPO_ROOT = Path(__file__).resolve().parents[3]
KNOWLEDGE_DIR = REPO_ROOT / "knowledge"


def _sample_input(org_id: str = "org-alpha") -> InvestigationInput:
    end = datetime(2026, 12, 23, 12, 0, 0, tzinfo=UTC)
    start = end - timedelta(minutes=15)
    return InvestigationInput(
        orgId=org_id,
        incidentId="inc-101",
        title="Checkout upstream payment timeout after deploy",
        services=["gateway", "checkout", "payment"],
        timeRange=TimeRange(start=start, end=end),
        allowCloudLlm=False,
        serviceDependencies={"gateway": ["checkout"], "checkout": ["payment"]},
        alerts=[
            {
                "service": "payment",
                "severity": "critical",
                "startsAt": (start + timedelta(minutes=1)).isoformat(),
            },
            {
                "service": "checkout",
                "severity": "high",
                "startsAt": (start + timedelta(minutes=4)).isoformat(),
            },
        ],
        deployments=[
            {
                "service": "payment",
                "commitSha": "deadbeef1234",
                "previousSha": "cafebabe5678",
                "author": "alice@acme.example",
                "diffSummary": "Reduced DB connection pool timeout from 5s to 200ms",
                "deployedAt": (start - timedelta(minutes=6)).isoformat(),
            }
        ],
        logs={
            "payment": [
                "ERROR payment pool exhausted timeout after 200 ms",
                "ERROR payment pool exhausted timeout after 210 ms",
            ],
            "checkout": ["ERROR checkout upstream timeout calling payment"],
        },
        metrics={
            "payment": {"error_rate": 0.35, "latency_p95": 1800.0},
            "checkout": {"error_rate": 0.18, "latency_p95": 1200.0},
            "gateway": {"error_rate": 0.02, "latency_p95": 150.0},
        },
        traces={
            "gateway": [
                {
                    "traceId": "tr-1",
                    "rootService": "gateway",
                    "durationMs": 1900,
                    "error": True,
                    "edges": [["gateway", "checkout"], ["checkout", "payment"]],
                }
            ]
        },
    )


def _setup_store(collection: str) -> KnowledgeStore:
    store = KnowledgeStore(
        url=":memory:",
        collection_name=collection,
        embedder=OfflineTestEmbedder(),
    )
    bootstrap_knowledge_store(store, KNOWLEDGE_DIR, org_id="org-alpha")
    return store


def test_critic_rejects_fabricated_evidence_and_handles_counter_evidence() -> None:
    now = datetime.now(UTC)
    breakdown = ScoreBreakdown(
        anomalyStrength=0.8,
        onsetOrder=0.8,
        graphPosition=0.8,
        deployProximity=0.8,
        logNovelty=0.8,
        similarIncident=0.8,
    )
    fake_hyp = Hypothesis(
        id="hyp-fake",
        incidentId="inc-1",
        culprit="payment",
        summary="Claim backed only by hallucinated ID",
        score=0.9,
        rank=1,
        scoreBreakdown=breakdown,
        evidenceIds=["ev-does-not-exist"],
        counterEvidenceIds=[],
        createdAt=now,
    )
    verdict = verify_hypotheses([fake_hyp], {"ev-real-1"})
    assert verdict.inconclusive is True
    assert verdict.rejected_count == 1
    assert verdict.stripped_evidence_ids == 1
    assert verdict.hypotheses[0].criticStatus == "rejected"
    assert verdict.hypotheses[0].evidenceIds == []

    # Counter-evidence challenging supporting evidence downgrades to weak -> inconclusive.
    challenged = Hypothesis(
        id="hyp-weak",
        incidentId="inc-1",
        culprit="gateway",
        summary="Challenged claim",
        score=0.7,
        rank=1,
        scoreBreakdown=breakdown,
        evidenceIds=["ev-1"],
        counterEvidenceIds=["ev-counter-1"],
        createdAt=now,
    )
    verdict2 = verify_hypotheses([challenged], {"ev-1", "ev-counter-1"})
    assert verdict2.inconclusive is True
    assert verdict2.hypotheses[0].criticStatus == "weak"


def test_multi_agent_graph_full_run_and_single_agent_failure_resilience() -> None:
    store = _setup_store("test_agents_kb")
    router = LlmRouter(adapters={"recorded": RecordedAdapter()}, mode="recorded")
    streamed_steps = []

    investigator = IncidentInvestigator(
        router=router,
        knowledge_store=store,
        on_step=streamed_steps.append,
    )
    result = investigator.run(_sample_input())
    assert result.inconclusive is False
    assert result.rootCause == "payment"
    assert result.stepCount <= 12
    assert len(result.checkpoints) == 6
    assert len(streamed_steps) == result.stepCount
    assert result.proposedAction is not None
    assert result.proposedAction.type == "rollback"
    assert result.proposedAction.service == "payment"
    assert result.proposedAction.params["targetSha"] == "cafebabe5678"
    assert all(e.id for e in result.evidence)
    valid_ids = {e.id for e in result.evidence}
    for hyp in result.hypotheses:
        assert all(eid in valid_ids for eid in hyp.evidenceIds)

    # Single-agent failure MUST NOT stop the other agents.
    def _boom(_inp, _ctx):
        raise RuntimeError("Loki cluster unreachable")

    resilient = IncidentInvestigator(
        router=router,
        knowledge_store=store,
        specialist_overrides={"logs": _boom},
    )
    res2 = resilient.run(_sample_input())
    assert "logs" in res2.failedAgents
    assert res2.rootCause == "payment"
    assert res2.inconclusive is False
    step_statuses = {s.agent: s.status for s in res2.agentSteps}
    assert step_statuses["logs"] == "failed"
    assert step_statuses["metrics"] == "succeeded"
    assert step_statuses["traces"] == "succeeded"
    assert step_statuses["code_change"] == "succeeded"


def test_postmortem_draft_redacts_secrets_and_preserves_real_evidence_ids() -> None:
    router = LlmRouter(adapters={"recorded": RecordedAdapter()}, mode="recorded")
    now = datetime(2026, 12, 23, 12, 0, 0, tzinfo=UTC)
    pm = generate_draft_postmortem(
        PostmortemGenerateInput(
            orgId="org-alpha",
            incidentId="inc-101",
            title="Payment timeout password=SecretPass99",
            impact="35% of checkouts delayed for alice@acme.example",
            rootCause="Pool timeout regression on payment deploy",
            evidenceIds=["ev-1", "ev-2", "ev-1"],
            actionsTaken=["Rolled back payment to cafebabe5678"],
            timezone="America/New_York",
        ),
        router=router,
    )
    assert pm.status == "draft"
    assert pm.evidenceIds == ["ev-1", "ev-2"]
    assert "SecretPass99" not in pm.title
    assert "alice@acme.example" not in pm.impact
    assert now.year == pm.createdAt.year


def test_internal_wave2_endpoints_auth_and_contracts(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", "wave2-internal-secret")
    app.state.knowledge_store = _setup_store("test_api_wave2")
    app.state.llm_router = LlmRouter(adapters={"recorded": RecordedAdapter()}, mode="recorded")
    client = TestClient(app)
    headers = {"Authorization": "Bearer wave2-internal-secret"}

    # 1. /internal/redact
    r_red = client.post(
        "/internal/redact",
        headers=headers,
        json={
            "orgId": "org-alpha",
            "text": "token=gsk_1234567890abcdef12345678 code=ACME-99",
            "customPatterns": [r"ACME-\d+"],
        },
    )
    assert r_red.status_code == 200
    assert "gsk_1234567890abcdef12345678" not in r_red.json()["redactedText"]
    assert "ACME-99" not in r_red.json()["redactedText"]
    assert r_red.json()["redacted"] is True

    # 2. /internal/investigate
    r_inv = client.post(
        "/internal/investigate",
        headers=headers,
        json=_sample_input().model_dump(mode="json"),
    )
    assert r_inv.status_code == 200
    inv = r_inv.json()
    assert inv["rootCause"] == "payment"
    assert inv["inconclusive"] is False
    assert inv["stepCount"] <= 12

    # 3. /internal/chat (timezone-aware, read-only, cites real chunk & evidence)
    r_chat = client.post(
        "/internal/chat",
        headers=headers,
        json={
            "orgId": "org-alpha",
            "incidentId": "inc-101",
            "message": "Why did checkout timeout happen? Check payment rollback.",
            "timezone": "Asia/Kolkata",
            "evidence": [
                {
                    "id": "ev-real-99",
                    "excerpt": "ERROR payment timeout after 200ms",
                    "timestamp": "2026-12-23T11:55:00Z",
                }
            ],
        },
    )
    assert r_chat.status_code == 200
    chat = r_chat.json()
    assert chat["readOnly"] is True
    assert chat["executedActions"] == []
    assert chat["evidenceIds"] == ["ev-real-99"]
    assert len(chat["citations"]) >= 1

    # 4. /internal/postmortem/generate
    r_pm = client.post(
        "/internal/postmortem/generate",
        headers=headers,
        json={
            "orgId": "org-alpha",
            "incidentId": "inc-101",
            "title": "Payment timeout regression",
            "evidenceIds": ["ev-real-99"],
            "actionsTaken": ["Rolled back payment"],
        },
    )
    assert r_pm.status_code == 200
    assert r_pm.json()["status"] == "draft"
    assert r_pm.json()["evidenceIds"] == ["ev-real-99"]

    # 5. Auth guard enforced on all Wave 2 endpoints
    for ep in [
        "/internal/redact",
        "/internal/investigate",
        "/internal/chat",
        "/internal/postmortem/generate",
    ]:
        assert client.post(ep, json={}).status_code == 401

    app.state.knowledge_store = None
    app.state.llm_router = None


def test_planner_preserves_http_status_on_llm_provider_error() -> None:
    from app.llm.base import LlmProviderAdapter, LlmProviderError, LlmProviderName, LlmRequest

    class _FailingAdapter(LlmProviderAdapter):
        @property
        def name(self) -> LlmProviderName:
            return "groq"

        @property
        def default_model(self) -> str:
            return "test-model"

        def is_configured(self) -> bool:
            return True

        def complete(self, _request: LlmRequest):
            raise LlmProviderError(
                "Groq returned HTTP 429",
                provider="groq",
                status_code=429,
                retryable=False,
            )

    router = LlmRouter(
        adapters={"groq": _FailingAdapter()},
        mode="groq",
        allow_cloud_llm_default=True,
        max_retries=0,
    )
    investigator = IncidentInvestigator(
        router=router,
        knowledge_store=_setup_store("test_err_status"),
    )
    inp = _sample_input("org-alpha").model_copy(update={"allowCloudLlm": True})
    result = investigator.run(inp)
    planner_step = next(s for s in result.agentSteps if s.agent == "planner")
    assert planner_step.status == "failed"
    assert planner_step.errorMessage == "LlmProviderError(provider=groq,http=429)"
    assert "http=429" in planner_step.outputSummary
