"""Tests for 3-way verdicts, all 5 advisory actions, code_change resilience, and model config."""

from __future__ import annotations

import json
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.agents import (
    IncidentInvestigator,
    InvestigationInput,
    InvestigationThresholds,
    load_thresholds_from_env,
    verify_hypotheses,
)
from app.llm import (
    GroqAdapter,
    LlmMessage,
    LlmProviderAdapter,
    LlmProviderError,
    LlmProviderName,
    LlmRequest,
    LlmResponse,
    LlmRouter,
    NvidiaAdapter,
    OllamaAdapter,
    RecordedAdapter,
)
from app.main import app
from app.schemas.contracts import TimeRange

REPO_ROOT = Path(__file__).resolve().parents[3]
TUNE_DIR = REPO_ROOT / "eval" / "scenarios" / "tune"


def _time_window() -> TimeRange:
    end = datetime(2026, 12, 24, 12, 0, 0, tzinfo=UTC)
    return TimeRange(start=end - timedelta(minutes=15), end=end)


def _recorded_router() -> LlmRouter:
    return LlmRouter(adapters={"recorded": RecordedAdapter()}, mode="recorded")


class _FailingLlmAdapter(LlmProviderAdapter):
    def __init__(self, *, sleep_seconds: float = 0.0) -> None:
        self._sleep = sleep_seconds

    @property
    def name(self) -> LlmProviderName:
        return "ollama"

    @property
    def default_model(self) -> str:
        return "test-failing-model"

    def is_configured(self) -> bool:
        return True

    def complete(self, request: LlmRequest) -> LlmResponse:
        if self._sleep > 0:
            time.sleep(self._sleep)
        raise LlmProviderError("simulated LLM outage", provider="ollama", retryable=False)


def _tune_scenario_to_input(scenario: dict[str, Any]) -> InvestigationInput:
    """Map a tune-split replay fixture to InvestigationInput using real Prometheus templates."""
    tr = _time_window()
    fx = scenario["telemetry_fixture"]
    services: list[str] = []
    deps: dict[str, list[str]] = {}
    metrics: dict[str, dict[str, float]] = {}
    logs: dict[str, list[str]] = {}
    deployments: list[dict[str, Any]] = []
    alerts: list[dict[str, Any]] = []

    for svc in fx["services"]:
        name = svc["name"]
        services.append(name)
        deps[name] = list(svc.get("dependencies", []))
        if svc.get("telemetry_present", True):
            metrics[name] = {
                "cpu_usage": float(svc.get("cpu_ratio", 0.0)),
                "memory_rss": float(svc.get("memory_mb", 0.0)),
                "error_rate": float(svc.get("error_rate", 0.0)),
                "latency_p95": float(svc.get("latency_p95_ms", 0.0)),
                "db_query_p95": float(svc.get("db_query_p95_ms", 0.0)),
            }
        if svc.get("log_samples"):
            logs[name] = list(svc["log_samples"])
        if svc.get("deploy_recent") and svc.get("deploy_sha"):
            age_sec = float(svc.get("deploy_age_sec") or 0.0)
            prev_sha = None
            for line in svc.get("log_samples", []):
                if "prev=" in line:
                    prev_sha = line.split("prev=")[1].split()[0].strip()
            deployments.append(
                {
                    "service": name,
                    "commitSha": svc["deploy_sha"],
                    "previousSha": prev_sha or "000000000000",
                    "author": "ci@acme.example",
                    "diffSummary": str(svc.get("deploy_message") or "deploy"),
                    "deployedAt": (tr.start - timedelta(seconds=age_sec)).isoformat(),
                }
            )

    for raw in fx.get("raw_alerts", []):
        offset = float(raw.get("starts_at_offset_sec", 0.0))
        alerts.append(
            {
                "alertname": raw.get("alertname", "Alert"),
                "service": raw["service"],
                "severity": raw.get("severity", "medium"),
                "startsAt": (tr.start + timedelta(seconds=offset)).isoformat(),
            }
        )

    return InvestigationInput(
        orgId="org-tune",
        incidentId=scenario["scenario_id"],
        title=scenario["scenario_id"],
        services=services,
        timeRange=tr,
        serviceDependencies=deps,
        alerts=alerts,
        deployments=deployments,
        logs=logs,
        metrics=metrics,
        missingSignals=list(fx.get("missing_signals", [])),
    )


def test_no_incident_verdict_on_quiet_telemetry_with_cold_drain3() -> None:
    """Quiet metrics + healthy cold-start logs (no alerts, no gaps) -> no_incident."""
    inv = IncidentInvestigator(router=_recorded_router())
    inp = InvestigationInput(
        orgId="org-quiet",
        incidentId="inc-quiet-1",
        title="Routine check window",
        services=["gateway", "catalog", "checkout", "payment"],
        timeRange=_time_window(),
        metrics={
            svc: {
                "cpu_usage": 0.12,
                "memory_rss": 34.0,
                "request_rate": 120.0,
                "error_rate": 0.002,
                "latency_p95": 48.0,
                "db_query_p95": 22.0,
            }
            for svc in ["gateway", "catalog", "checkout", "payment"]
        },
        logs={
            svc: [f"{svc} health check ok"]
            for svc in ["gateway", "catalog", "checkout", "payment"]
        },
        alerts=[],
        missingSignals=[],
    )
    res = inv.run(inp)
    assert res.verdict == "no_incident"
    assert res.inconclusive is False
    assert res.rootCause is None
    assert res.proposedAction is not None
    assert res.proposedAction.type == "none"


def test_inconclusive_verdict_on_missing_signals_or_empty_telemetry() -> None:
    """Missing/degraded telemetry MUST return inconclusive (never no_incident)."""
    inv = IncidentInvestigator(router=_recorded_router())
    inp_missing = InvestigationInput(
        orgId="org-gap",
        incidentId="inc-gap-1",
        title="Scrape gap incident",
        services=["gateway", "checkout", "payment"],
        timeRange=_time_window(),
        metrics={"gateway": {"error_rate": 0.09, "latency_p95": 48.0}},
        alerts=[
            {
                "alertname": "ServiceDown",
                "service": "checkout",
                "severity": "critical",
                "startsAt": _time_window().start.isoformat(),
            }
        ],
        missingSignals=["prometheus scrape gap: checkout, payment"],
    )
    res = inv.run(inp_missing)
    assert res.verdict == "inconclusive"
    assert res.inconclusive is True
    assert res.rootCause is None
    assert res.proposedAction is not None
    assert res.proposedAction.type == "none"

    # Empty telemetry (no metrics, no logs, no alerts, no traces) -> inconclusive.
    inp_empty = InvestigationInput(
        orgId="org-empty",
        incidentId="inc-empty-1",
        title="No data available",
        services=["checkout"],
        timeRange=_time_window(),
    )
    res_empty = inv.run(inp_empty)
    assert res_empty.verdict == "inconclusive"
    assert res_empty.inconclusive is True
    assert res_empty.rootCause is None
    assert res_empty.proposedAction is not None
    assert res_empty.proposedAction.type == "none"

    # Direct critic check: missing_signals overrides quiet metrics.
    cv = verify_hypotheses(
        [],
        set(),
        missing_signals=["loki unavailable"],
        max_anomaly=0.05,
        max_error_rate=0.0,
        alert_count=0,
    )
    assert cv.verdict == "inconclusive"
    assert cv.inconclusive is True


def test_all_five_proposed_action_types_from_real_signals() -> None:
    """_node_report emits rollback, feature_flag, scale, restart, and none accurately."""
    inv = IncidentInvestigator(router=_recorded_router())
    tr = _time_window()

    # 1. rollback (recent deploy with previousSha + error spike)
    res_rollback = inv.run(
        InvestigationInput(
            orgId="org-a",
            incidentId="inc-rb",
            title="Bad deploy timeout spike",
            services=["checkout"],
            timeRange=tr,
            deployments=[
                {
                    "service": "checkout",
                    "commitSha": "newsha1234",
                    "previousSha": "oldsha5678",
                    "author": "dev@acme.example",
                    "diffSummary": "Lower timeout to 50ms",
                    "deployedAt": (tr.start - timedelta(minutes=2)).isoformat(),
                }
            ],
            metrics={"checkout": {"error_rate": 0.28, "latency_p95": 560.0}},
            logs={"checkout": ["ERROR upstream_timeout 504"]},
            alerts=[
                {
                    "service": "checkout",
                    "severity": "critical",
                    "startsAt": tr.start.isoformat(),
                }
            ],
        )
    )
    assert res_rollback.verdict == "fault"
    assert res_rollback.proposedAction is not None
    assert res_rollback.proposedAction.type == "rollback"
    assert res_rollback.proposedAction.params["targetSha"] == "oldsha5678"
    assert res_rollback.proposedAction.params["currentSha"] == "newsha1234"

    # 2. feature_flag (DB slowdown; observed alert label flagKey respected when provided)
    res_ff_label = inv.run(
        InvestigationInput(
            orgId="org-a",
            incidentId="inc-ff-1",
            title="Catalog DB slowdown",
            services=["catalog"],
            timeRange=tr,
            metrics={"catalog": {"db_query_p95": 1180.0, "latency_p95": 1260.0}},
            logs={"catalog": ["db_slow_query duration_ms=1180"]},
            alerts=[
                {
                    "service": "catalog",
                    "severity": "high",
                    "labels": {"flagKey": "catalog_read_cache"},
                    "startsAt": tr.start.isoformat(),
                }
            ],
        )
    )
    assert res_ff_label.verdict == "fault"
    assert res_ff_label.proposedAction is not None
    assert res_ff_label.proposedAction.type == "feature_flag"
    assert res_ff_label.proposedAction.params == {
        "service": "catalog",
        "flagKey": "catalog_read_cache",
        "enabled": True,
    }

    # 3. scale (CPU saturation; does not invent currentReplicas when absent)
    res_scale = inv.run(
        InvestigationInput(
            orgId="org-a",
            incidentId="inc-scale-1",
            title="Catalog CPU spike",
            services=["catalog"],
            timeRange=tr,
            metrics={"catalog": {"cpu_usage": 0.91, "latency_p95": 620.0}},
            logs={"catalog": ["cpu_pressure service=catalog ratio=0.91"]},
            alerts=[
                {
                    "alertname": "HighCPU",
                    "service": "catalog",
                    "severity": "high",
                    "startsAt": tr.start.isoformat(),
                }
            ],
        )
    )
    assert res_scale.verdict == "fault"
    assert res_scale.proposedAction is not None
    assert res_scale.proposedAction.type == "scale"
    assert res_scale.proposedAction.params["service"] == "catalog"
    assert res_scale.proposedAction.params["targetReplicas"] == 4
    assert "currentReplicas" not in res_scale.proposedAction.params

    # 4. restart (memory leak even if harmless deploy occurred with low error/novelty)
    res_restart = inv.run(
        InvestigationInput(
            orgId="org-a",
            incidentId="inc-restart-1",
            title="Payment memory leak",
            services=["payment"],
            timeRange=tr,
            deployments=[
                {
                    "service": "payment",
                    "commitSha": "harmless111",
                    "previousSha": "prev000",
                    "author": "dev@acme.example",
                    "diffSummary": "chore: readme typo",
                    "deployedAt": (tr.start - timedelta(minutes=3)).isoformat(),
                }
            ],
            metrics={"payment": {"memory_rss": 94.0, "error_rate": 0.002, "latency_p95": 480.0}},
            logs={"payment": ["heap growth monotonic", "gc pause exceeded 400ms"]},
            alerts=[
                {
                    "alertname": "MemoryLeak",
                    "service": "payment",
                    "severity": "high",
                    "startsAt": tr.start.isoformat(),
                }
            ],
        )
    )
    assert res_restart.verdict == "fault"
    assert res_restart.proposedAction is not None
    assert res_restart.proposedAction.type == "restart"
    assert res_restart.proposedAction.params["service"] == "payment"

    # 5. none (fault without matching remediation template -> operator review)
    res_none = inv.run(
        InvestigationInput(
            orgId="org-a",
            incidentId="inc-none-1",
            title="Unclassified latency anomaly",
            services=["gateway"],
            timeRange=tr,
            metrics={"gateway": {"latency_p95": 950.0, "error_rate": 0.001}},
            alerts=[
                {
                    "alertname": "UnusualLatencyPattern",
                    "service": "gateway",
                    "severity": "high",
                    "startsAt": tr.start.isoformat(),
                }
            ],
        )
    )
    assert res_none.verdict == "fault"
    assert res_none.proposedAction is not None
    assert res_none.proposedAction.type == "none"


def test_code_change_preserves_signals_on_llm_failure_and_timeout() -> None:
    """code_change keeps latest_deploy and deploy_minutes_before even if LLM fails/times out."""
    tr = _time_window()
    older_deploy = {
        "service": "checkout",
        "commitSha": "older1111",
        "previousSha": "base0000",
        "author": "a@acme.example",
        "diffSummary": "old release",
        "deployedAt": (tr.start - timedelta(minutes=50)).isoformat(),
    }
    closest_deploy = {
        "service": "checkout",
        "commitSha": "closest2222",
        "previousSha": "older1111",
        "author": "b@acme.example",
        "diffSummary": "tighten timeout",
        "deployedAt": (tr.start - timedelta(minutes=3)).isoformat(),
    }
    inp = InvestigationInput(
        orgId="org-cc",
        incidentId="inc-cc-1",
        title="Checkout regression after deploy",
        services=["checkout"],
        timeRange=tr,
        deployments=[older_deploy, closest_deploy],
        metrics={"checkout": {"error_rate": 0.30, "latency_p95": 700.0}},
        logs={"checkout": ["ERROR upstream_timeout"]},
        alerts=[{"service": "checkout", "severity": "critical", "startsAt": tr.start.isoformat()}],
        agentTimeoutSeconds=0.6,
    )

    # Case A: LLM fails immediately -> deterministic signals preserved.
    fail_router = LlmRouter(
        adapters={"ollama": _FailingLlmAdapter(sleep_seconds=0.0)},
        mode="ollama",
        max_retries=0,
    )
    res_fail = IncidentInvestigator(router=fail_router).run(inp)
    assert res_fail.verdict == "fault"
    assert "code_change" not in res_fail.failedAgents
    assert res_fail.proposedAction is not None
    assert res_fail.proposedAction.type == "rollback"
    assert res_fail.proposedAction.params["currentSha"] == "closest2222"
    assert res_fail.proposedAction.params["targetSha"] == "older1111"
    # Confirm deploy_minutes_before (~3 min -> proximity ~0.975, NOT 50 min -> ~0.583).
    assert res_fail.hypotheses[0].scoreBreakdown.deployProximity > 0.9

    # Case B: LLM hangs past agentTimeoutSeconds -> rescue keeps code_change signals intact!
    slow_router = LlmRouter(
        adapters={"ollama": _FailingLlmAdapter(sleep_seconds=1.2)},
        mode="ollama",
        max_retries=0,
    )
    res_timeout = IncidentInvestigator(router=slow_router).run(inp)
    assert res_timeout.verdict == "fault"
    assert res_timeout.proposedAction is not None
    assert res_timeout.proposedAction.type == "rollback"
    assert res_timeout.proposedAction.params["currentSha"] == "closest2222"
    assert res_timeout.proposedAction.params["targetSha"] == "older1111"
    assert res_timeout.hypotheses[0].scoreBreakdown.deployProximity > 0.9

    # Case C: Missing deployedAt does NOT fabricate deploy_minutes_before=0.0.
    inp_no_ts = InvestigationInput(
        orgId="org-cc",
        incidentId="inc-cc-nots",
        title="Deploy without timestamp",
        services=["checkout"],
        timeRange=tr,
        deployments=[
            {
                "service": "checkout",
                "commitSha": "nots111",
                "previousSha": "base000",
                "author": "a@acme.example",
                "diffSummary": "no timestamp",
            }
        ],
        metrics={"checkout": {"error_rate": 0.25}},
        alerts=[{"service": "checkout", "severity": "high", "startsAt": tr.start.isoformat()}],
    )
    res_nots = IncidentInvestigator(router=_recorded_router()).run(inp_no_ts)
    assert res_nots.hypotheses[0].scoreBreakdown.deployProximity == 0.0
    assert res_nots.proposedAction is not None
    assert res_nots.proposedAction.type == "rollback"


def test_investigation_input_extra_forbid_422_and_secret_scrubbing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Unknown camelCase keys fail fast with 422 and never echo secrets."""
    with pytest.raises(ValidationError):
        InvestigationInput.model_validate(
            {
                "orgId": "org-1",
                "incidentId": "inc-1",
                "title": "Schema check",
                "services": ["gateway"],
                "timeRange": {
                    "start": "2026-12-24T11:45:00Z",
                    "end": "2026-12-24T12:00:00Z",
                },
                "unexpectedCamelKey": "should-fail",
            }
        )

    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", "test-token-extra-forbid")
    client = TestClient(app)
    canary = "gsk_DO_NOT_LEAK_422_CANARY_123456"
    resp = client.post(
        "/internal/investigate",
        headers={"Authorization": "Bearer test-token-extra-forbid"},
        json={
            "orgId": "org-1",
            "incidentId": "inc-422-extra",
            "title": f"Bad key with {canary}",
            "services": ["gateway"],
            "timeRange": {
                "start": "2026-12-24T11:45:00Z",
                "end": "2026-12-24T12:00:00Z",
            },
            "missingMetrics": [f"token={canary}"],
        },
    )
    assert resp.status_code == 422
    assert canary not in resp.text


def test_no_retired_hardcoded_models_and_env_precedence(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Adapters require explicit model env vars and honor LLM_MODEL_<ROLE> precedence."""
    for var in (
        "GROQ_MODEL",
        "NVIDIA_MODEL",
        "OLLAMA_MODEL",
        "LLM_MODEL_PLANNER",
        "LLM_MODEL_SYNTHESIZER",
        "LLM_MODEL_CRITIC",
    ):
        monkeypatch.delenv(var, raising=False)

    req = LlmRequest(
        role_name="planner",
        org_id="org-m",
        messages=(LlmMessage(role="user", content="plan"),),
    )

    groq = GroqAdapter(api_key="test-key")
    nvidia = NvidiaAdapter(api_key="test-key")
    ollama = OllamaAdapter(base_url="http://127.0.0.1:11434")

    assert groq.default_model == ""
    assert nvidia.default_model == ""
    assert ollama.default_model == ""

    with pytest.raises(LlmProviderError, match="LLM_MODEL_PLANNER or GROQ_MODEL"):
        groq.complete(req)
    with pytest.raises(LlmProviderError, match="LLM_MODEL_PLANNER or NVIDIA_MODEL"):
        nvidia.complete(req)
    with pytest.raises(LlmProviderError, match="LLM_MODEL_PLANNER or OLLAMA_MODEL"):
        ollama.complete(req)

    # Precedence: LLM_MODEL_<ROLE> overrides provider default env var.
    monkeypatch.setenv("GROQ_MODEL", "provider-default-model")
    monkeypatch.setenv("LLM_MODEL_PLANNER", "role-specific-model")
    groq2 = GroqAdapter(api_key="test-key")
    assert groq2._resolve_model(req) == "role-specific-model"
    critic_req = LlmRequest(
        role_name="critic",
        org_id="org-m",
        messages=(LlmMessage(role="user", content="verify"),),
    )
    assert groq2._resolve_model(critic_req) == "provider-default-model"

    # Configurable thresholds honor env vars.
    monkeypatch.setenv("RCA_MIN_CONFIDENCE", "0.62")
    monkeypatch.setenv("RCA_QUIET_MAX_ANOMALY", "0.22")
    th = load_thresholds_from_env()
    assert isinstance(th, InvestigationThresholds)
    assert th.min_confidence == pytest.approx(0.62)
    assert th.quiet_max_anomaly == pytest.approx(0.22)


def test_tune_split_scenarios_verdicts_culprits_and_actions() -> None:
    """Tune-split scenarios ONLY (never test/hard_holdout/unseen_v2)."""
    scenario_paths = sorted(TUNE_DIR.glob("tune-*.json"))
    assert len(scenario_paths) == 10

    inv = IncidentInvestigator(router=_recorded_router())
    for path in scenario_paths:
        sc = json.loads(path.read_text(encoding="utf-8"))
        res = inv.run(_tune_scenario_to_input(sc))
        sid = sc["scenario_id"]

        if sc["root_cause_type"] == "healthy":
            assert res.verdict == "no_incident", f"{sid}: expected no_incident, got {res.verdict}"
            assert res.inconclusive is False
            assert res.rootCause is None
            assert res.proposedAction is not None and res.proposedAction.type == "none"
        elif sc["inconclusive_expected"]:
            assert res.verdict == "inconclusive", f"{sid}: expected inconclusive, got {res.verdict}"
            assert res.inconclusive is True
            assert res.rootCause is None
            assert res.proposedAction is not None and res.proposedAction.type == "none"
        else:
            assert res.verdict == "fault", f"{sid}: expected fault, got {res.verdict}"
            assert res.inconclusive is False
            assert res.rootCause in sc["culprit_services"], (
                f"{sid}: culprit {res.rootCause!r} not in {sc['culprit_services']}"
            )
            assert res.proposedAction is not None
            assert res.proposedAction.type == sc["expected_action"], (
                f"{sid}: expected action {sc['expected_action']!r}, "
                f"got {res.proposedAction.type!r}"
            )
