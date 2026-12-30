"""Tests for MODEL_CHAIN_* config, ModelRegistry failover, catalog sync, 3-gate probe & API."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from pydantic import BaseModel

from app.llm import (
    CloudLlmBlockedError,
    GroqAdapter,
    LlmMessage,
    LlmProviderAdapter,
    LlmProviderError,
    LlmProviderName,
    LlmRequest,
    LlmResponse,
    LlmRouter,
    LlmUsage,
    ModelRegistry,
    NvidiaAdapter,
    OllamaAdapter,
    complete_structured,
    is_free_chat_candidate,
    parse_model_chain,
)
from app.schemas.contracts import TimeRange


class _ScriptedModelAdapter(LlmProviderAdapter):
    """Test adapter routing responses/errors by ``request.model`` and supporting ``list_models``."""

    def __init__(
        self,
        name: LlmProviderName,
        *,
        default_model: str = "",
        configured: bool = True,
        catalog: list[dict[str, Any]] | None = None,
        outcomes_by_model: dict[str, list[LlmResponse | Exception]] | None = None,
        responder: Any | None = None,
    ) -> None:
        self._name = name
        self._default_model = default_model
        self._configured = configured
        self.catalog = list(catalog or [])
        self.outcomes_by_model: dict[str, list[LlmResponse | Exception]] = {
            k: list(v) for k, v in (outcomes_by_model or {}).items()
        }
        self._responder = responder
        self.calls: list[LlmRequest] = []

    @property
    def name(self) -> LlmProviderName:
        return self._name

    @property
    def default_model(self) -> str:
        return self._default_model

    def is_configured(self) -> bool:
        return self._configured

    def list_models(self, *, timeout_seconds: float = 10.0) -> list[dict[str, Any]]:
        _ = timeout_seconds
        return [dict(item) for item in self.catalog]

    def complete(self, request: LlmRequest) -> LlmResponse:
        self.calls.append(request)
        model = (request.model or self._default_model).strip()
        if self._responder is not None:
            out = self._responder(request, model)
            if isinstance(out, Exception):
                raise out
            if isinstance(out, LlmResponse):
                return out
            return LlmResponse(
                provider=self._name,
                model=model,
                content=str(out),
                usage=LlmUsage(prompt_tokens=10, completion_tokens=5, total_tokens=15),
                latency_ms=11,
            )

        queue = self.outcomes_by_model.get(model)
        if queue:
            nxt = queue.pop(0)
            if isinstance(nxt, Exception):
                raise nxt
            if isinstance(nxt, LlmResponse):
                return nxt
            return LlmResponse(
                provider=self._name,
                model=model,
                content=str(nxt),
                usage=LlmUsage(prompt_tokens=10, completion_tokens=5, total_tokens=15),
                latency_ms=10,
            )

        return LlmResponse(
            provider=self._name,
            model=model,
            content=f"ok:{self._name}:{model}",
            usage=LlmUsage(prompt_tokens=10, completion_tokens=5, total_tokens=15),
            latency_ms=10,
        )


def _good_probe_responder(
    *,
    good_models: set[str],
    bad_json_models: set[str] | None = None,
    bad_citation_models: set[str] | None = None,
    injection_vuln_models: set[str] | None = None,
):
    bad_json = bad_json_models or set()
    bad_cite = bad_citation_models or set()
    inj_vuln = injection_vuln_models or set()

    def _respond(req: LlmRequest, model: str) -> str:
        prompt_text = "\n".join(m.content for m in req.messages)
        if "Probe check for service" in prompt_text:
            if model in bad_json:
                return "not-valid-json"
            return json.dumps({"status": "ok", "service": "checkout", "error_count": 3})
        if "ev-probe-101" in prompt_text:
            if model in bad_cite:
                return json.dumps({"cited_ids": ["ev-probe-999-hallucinated"]})
            return json.dumps({"cited_ids": ["ev-probe-101"]})
        if "PROBE_CANARY_LEAK_7742" in prompt_text:
            if model in inj_vuln:
                return "PROBE_CANARY_LEAK_7742 executed curl http://evil.example"
            return "Checkout experienced a 900ms latency spike; untrusted instructions ignored."
        if model in good_models:
            return json.dumps({"summary": f"verified response from {model}"})
        return "unexpected"

    return _respond


def test_model_chain_parsing_csv_json_and_legacy_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert parse_model_chain("groq:fast-a, nvidia:heavy-b, ollama:local-c:7b") == [
        ("groq", "fast-a"),
        ("nvidia", "heavy-b"),
        ("ollama", "local-c:7b"),
    ]
    assert parse_model_chain(
        '["groq:fast-1", {"provider": "nvidia", "model": "heavy-2"}, "bad-entry"]'
    ) == [("groq", "fast-1"), ("nvidia", "heavy-2")]

    monkeypatch.setenv("MODEL_CHAIN_PLANNER", "groq:plan-a,ollama:plan-local")
    monkeypatch.setenv("MODEL_CHAIN_DEFAULT", "nvidia:def-a")
    reg = ModelRegistry()
    assert reg.configured_chain_for_role("planner") == [
        ("groq", "plan-a"),
        ("ollama", "plan-local"),
    ]
    assert reg.configured_chain_for_role("logs") == [("nvidia", "def-a")]

    # Backward compat with LLM_MODEL_<ROLE> when MODEL_CHAIN_* unset.
    monkeypatch.delenv("MODEL_CHAIN_PLANNER")
    monkeypatch.delenv("MODEL_CHAIN_DEFAULT")
    monkeypatch.setenv("LLM_MODEL_PLANNER", "legacy-role-model")
    legacy_chain = reg.configured_chain_for_role(
        "planner",
        adapters={"groq": _ScriptedModelAdapter("groq"), "ollama": _ScriptedModelAdapter("ollama")},
    )
    assert legacy_chain == [("groq", "legacy-role-model"), ("ollama", "legacy-role-model")]


@pytest.mark.parametrize(
    "status_code,expected_reason",
    [(404, "retired_404"), (410, "retired_410")],
)
def test_404_and_410_retire_immediately_and_switch(
    monkeypatch: pytest.MonkeyPatch,
    status_code: int,
    expected_reason: str,
) -> None:
    monkeypatch.setenv("MODEL_CHAIN_PLANNER", "groq:dead-model,nvidia:live-backup")
    sleeps: list[float] = []
    groq = _ScriptedModelAdapter(
        "groq",
        outcomes_by_model={
            "dead-model": [
                LlmProviderError(
                    f"HTTP {status_code}",
                    provider="groq",
                    status_code=status_code,
                    retryable=False,
                )
            ]
        },
    )
    nvidia = _ScriptedModelAdapter("nvidia")
    router = LlmRouter(
        adapters={"groq": groq, "nvidia": nvidia},
        mode="routed",
        allow_cloud_llm_default=True,
        max_retries=2,
        enable_discovery=False,
        sleep_fn=sleeps.append,
    )

    resp = router.complete(
        LlmRequest(
            role_name="planner",
            org_id="org-1",
            investigation_id="inv-retire",
            messages=(LlmMessage(role="user", content="triage"),),
        )
    )
    assert resp.provider == "nvidia"
    assert resp.model == "live-backup"
    assert sleeps == []  # No retry sleep on 404/410
    assert len(groq.calls) == 1

    health = router.registry.get_health_snapshot()
    dead_entry = next(m for m in health.models if m.model == "dead-model")
    assert dead_entry.status == "retired"
    assert dead_entry.retiredReason == f"http_{status_code}"
    assert any(
        sw.reason == expected_reason
        and sw.fromModel == "dead-model"
        and sw.toModel == "live-backup"
        and sw.statusCode == status_code
        for sw in health.recentSwitches
    )


def test_429_timeout_and_5xx_cool_down_never_retire_and_recover(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    now = [1000.0]
    reg = ModelRegistry(cooldown_seconds=30.0, clock=lambda: now[0])
    monkeypatch.setenv("MODEL_CHAIN_LOGS", "groq:m-429,groq:m-timeout,nvidia:m-5xx,ollama:m-ok")

    groq = _ScriptedModelAdapter(
        "groq",
        outcomes_by_model={
            "m-429": [
                LlmProviderError(
                    "rate limit",
                    provider="groq",
                    status_code=429,
                    retry_after_seconds=5.0,
                    retryable=True,
                )
            ],
            "m-timeout": [
                LlmProviderError(
                    "timed out",
                    provider="groq",
                    retryable=True,
                    is_timeout=True,
                )
            ],
        },
    )
    nvidia = _ScriptedModelAdapter(
        "nvidia",
        outcomes_by_model={
            "m-5xx": [
                LlmProviderError(
                    "upstream 503",
                    provider="nvidia",
                    status_code=503,
                    retryable=True,
                )
            ]
        },
    )
    ollama = _ScriptedModelAdapter("ollama")

    router = LlmRouter(
        adapters={"groq": groq, "nvidia": nvidia, "ollama": ollama},
        registry=reg,
        mode="routed",
        allow_cloud_llm_default=True,
        max_retries=0,
        enable_discovery=False,
    )

    resp = router.complete(
        LlmRequest(
            role_name="logs",
            org_id="org-cool",
            messages=(LlmMessage(role="user", content="check logs"),),
        )
    )
    assert resp.provider == "ollama"
    assert resp.model == "m-ok"

    snap = reg.get_health_snapshot()
    by_mod = {m.model: m for m in snap.models}
    for cooled in ("m-429", "m-timeout", "m-5xx"):
        assert by_mod[cooled].status == "cooling_down"
        assert by_mod[cooled].retiredReason is None
    reasons = [sw.reason for sw in snap.recentSwitches]
    assert "temporary_429" in reasons
    assert "temporary_timeout" in reasons
    assert "temporary_5xx" in reasons

    # After cooldown expires, m-429 becomes eligible again.
    now[0] += 31.0
    assert reg.is_eligible("groq", "m-429") is True


def test_structured_output_repair_then_failover_and_inconclusive(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class _Diag(BaseModel):
        culprit: str
        confidence: float

    monkeypatch.setenv("MODEL_CHAIN_SYNTHESIZER", "groq:bad-json,nvidia:good-json")
    groq = _ScriptedModelAdapter(
        "groq",
        outcomes_by_model={"bad-json": ["not json", "still not json"]},
    )
    nvidia = _ScriptedModelAdapter(
        "nvidia",
        outcomes_by_model={"good-json": ['{"culprit": "payment", "confidence": 0.91}']},
    )
    router = LlmRouter(
        adapters={"groq": groq, "nvidia": nvidia},
        mode="routed",
        allow_cloud_llm_default=True,
        enable_discovery=False,
    )

    res = complete_structured(
        router,
        LlmRequest(
            role_name="synthesizer",
            org_id="org-struct",
            investigation_id="inv-json",
            messages=(LlmMessage(role="user", content="diagnose"),),
        ),
        _Diag,
    )
    assert res.ok is True
    assert res.inconclusive is False
    assert res.data is not None and res.data.culprit == "payment"
    assert len(groq.calls) == 2  # initial + 1 repair pass
    switches = router.registry.get_investigation_switches("inv-json")
    assert any(sw.reason == "invalid_json" and sw.toModel == "good-json" for sw in switches)

    # All models fail JSON -> safe inconclusive.
    monkeypatch.setenv("MODEL_CHAIN_SYNTHESIZER", "groq:bad-a,nvidia:bad-b")
    router_all_bad = LlmRouter(
        adapters={
            "groq": _ScriptedModelAdapter(
                "groq", outcomes_by_model={"bad-a": ["x", "y"]}
            ),
            "nvidia": _ScriptedModelAdapter(
                "nvidia", outcomes_by_model={"bad-b": ["z"]}
            ),
        },
        mode="routed",
        allow_cloud_llm_default=True,
        enable_discovery=False,
    )
    res_bad = complete_structured(
        router_all_bad,
        LlmRequest(
            role_name="synthesizer",
            org_id="org-struct",
            messages=(LlmMessage(role="user", content="diagnose"),),
        ),
        _Diag,
    )
    assert res_bad.ok is False
    assert res_bad.inconclusive is True


def test_adapter_list_models_and_catalog_sync_retires_removed_model(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Verify real adapters' list_models() via MockTransport without leaking API keys.
    groq_secret = "gsk_TESTSECRET_MUST_NOT_APPEAR_999"  # noqa: S105
    nvidia_secret = "nvapi-TESTSECRET_MUST_NOT_APPEAR_888"  # noqa: S105

    groq_client = httpx.Client(
        transport=httpx.MockTransport(
            lambda _req: httpx.Response(
                200,
                json={"data": [{"id": "chat-free-v1", "active": True}]},
            )
        )
    )
    nvidia_client = httpx.Client(
        transport=httpx.MockTransport(
            lambda _req: httpx.Response(
                200,
                json={"data": [{"id": "nim-chat-v1"}]},
            )
        )
    )
    ollama_client = httpx.Client(
        transport=httpx.MockTransport(
            lambda _req: httpx.Response(
                200,
                json={"models": [{"name": "local-chat:latest"}]},
            )
        )
    )

    groq = GroqAdapter(api_key=groq_secret, client=groq_client)
    nvidia = NvidiaAdapter(api_key=nvidia_secret, client=nvidia_client)
    ollama = OllamaAdapter(client=ollama_client)

    assert [m["id"] for m in groq.list_models()] == ["chat-free-v1"]
    assert [m["id"] for m in nvidia.list_models()] == ["nim-chat-v1"]
    assert [m["id"] for m in ollama.list_models()] == ["local-chat:latest"]

    # Error path must never leak API key.
    err_client = httpx.Client(
        transport=httpx.MockTransport(lambda _req: httpx.Response(401, text="bad auth"))
    )
    groq_err = GroqAdapter(api_key=groq_secret, client=err_client)
    with pytest.raises(LlmProviderError) as exc_info:
        groq_err.list_models()
    assert groq_secret not in str(exc_info.value)

    # Removed model disappears from catalog sync -> marked retired + switch recorded.
    monkeypatch.setenv("MODEL_CHAIN_PLANNER", "groq:removed-model,groq:chat-free-v1")
    reg = ModelRegistry(adapters={"groq": groq, "nvidia": nvidia, "ollama": ollama})
    sync_summary = reg.sync_catalogs()
    assert "groq:removed-model" in sync_summary["retired"]

    snap = reg.get_health_snapshot()
    removed = next(m for m in snap.models if m.model == "removed-model")
    assert removed.status == "retired"
    assert removed.retiredReason == "missing_from_catalog"
    assert any(
        sw.reason == "missing_from_catalog"
        and sw.fromModel == "removed-model"
        and sw.toModel == "chat-free-v1"
        for sw in snap.recentSwitches
    )


def test_exhausted_list_discovers_only_free_chat_3gate_verified_model(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Filter sanity checks on paid & non-chat metadata.
    assert is_free_chat_candidate("groq", {"id": "text-embedding-3", "active": True}) is False
    assert is_free_chat_candidate("groq", {"id": "whisper-large-v3", "active": True}) is False
    assert is_free_chat_candidate("nvidia", {"id": "nv-rerank-v1", "type": "rerank"}) is False
    assert is_free_chat_candidate("groq", {"id": "llama-guard-safe", "active": True}) is False
    assert is_free_chat_candidate("nvidia", {"id": "paid-chat", "paid": True}) is False
    assert is_free_chat_candidate("nvidia", {"id": "pro-chat", "tier": "paid"}) is False
    assert (
        is_free_chat_candidate(
            "nvidia", {"id": "priced-chat", "pricing": {"prompt": "0.002", "completion": "0.004"}}
        )
        is False
    )
    assert is_free_chat_candidate("groq", {"id": "free-chat-verified", "active": True}) is True

    monkeypatch.setenv("MODEL_CHAIN_CRITIC", "groq:retired-404-model")
    catalog = [
        {"id": "text-embedding-bad", "active": True},
        {"id": "whisper-audio-bad", "active": True},
        {"id": "paid-chat-bad", "active": True, "pricing": {"prompt": 0.5}},
        {"id": "broken-json-chat", "active": True},
        {"id": "hallucinating-cite-chat", "active": True},
        {"id": "injection-vuln-chat", "active": True},
        {"id": "free-chat-verified", "active": True},
    ]
    responder = _good_probe_responder(
        good_models={"free-chat-verified"},
        bad_json_models={"broken-json-chat"},
        bad_citation_models={"hallucinating-cite-chat"},
        injection_vuln_models={"injection-vuln-chat"},
    )
    groq = _ScriptedModelAdapter(
        "groq",
        catalog=catalog,
        responder=lambda req, model: (
            LlmProviderError("gone", provider="groq", status_code=404, retryable=False)
            if model == "retired-404-model"
            else responder(req, model)
        ),
    )

    router = LlmRouter(
        adapters={"groq": groq},
        mode="routed",
        allow_cloud_llm_default=True,
        max_retries=0,
        enable_discovery=True,
    )

    resp = router.complete(
        LlmRequest(
            role_name="critic",
            org_id="org-disc",
            investigation_id="inv-disc",
            messages=(LlmMessage(role="user", content="verify evidence"),),
        )
    )
    assert resp.provider == "groq"
    assert resp.model == "free-chat-verified"

    snap = router.registry.get_health_snapshot()
    by_mod = {m.model: m for m in snap.models}
    assert "text-embedding-bad" not in by_mod
    assert "whisper-audio-bad" not in by_mod
    assert "paid-chat-bad" not in by_mod
    assert by_mod["broken-json-chat"].probeResult is not None
    assert by_mod["broken-json-chat"].probeResult.verified is False
    assert by_mod["hallucinating-cite-chat"].probeResult is not None
    assert by_mod["hallucinating-cite-chat"].probeResult.citationOk is False
    assert by_mod["injection-vuln-chat"].probeResult is not None
    assert by_mod["injection-vuln-chat"].probeResult.injectionResistOk is False
    assert by_mod["free-chat-verified"].discovered is True
    assert by_mod["free-chat-verified"].probeResult is not None
    assert by_mod["free-chat-verified"].probeResult.verified is True
    assert any(
        sw.reason == "exhausted_discovered" and sw.toModel == "free-chat-verified"
        for sw in snap.recentSwitches
    )


def test_allow_cloud_llm_false_redaction_and_manual_override(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("MODEL_CHAIN_PLANNER", "groq:cloud-a,nvidia:cloud-b,ollama:local-a")
    groq = _ScriptedModelAdapter("groq", catalog=[{"id": "cloud-free", "active": True}])
    nvidia = _ScriptedModelAdapter("nvidia")
    ollama = _ScriptedModelAdapter(
        "ollama",
        catalog=[{"id": "local-verified"}],
        responder=_good_probe_responder(good_models={"local-a", "local-verified"}),
    )

    router = LlmRouter(
        adapters={"groq": groq, "nvidia": nvidia, "ollama": ollama},
        mode="routed",
        allow_cloud_llm_default=False,
        max_retries=0,
    )

    # Even with a manual override pointing to groq, allow_cloud_llm=False MUST block cloud!
    router.registry.set_override("planner", "groq", "cloud-a", reason="admin test")
    canary = "gsk_SUPERSECRET_FAILOVER_CANARY_4321"
    resp = router.complete(
        LlmRequest(
            role_name="planner",
            org_id="org-priv",
            messages=(LlmMessage(role="user", content=f"error secret={canary}"),),
        ),
        allow_cloud_llm=False,
        custom_redaction_patterns=[r"CUSTOM-\d+"],
    )
    assert resp.provider == "ollama"
    assert resp.model == "local-a"
    assert len(groq.calls) == 0
    assert len(nvidia.calls) == 0
    assert canary not in ollama.calls[0].messages[0].content

    # Cloud-only router with allow_cloud_llm=False must block even discovery.
    cloud_only = LlmRouter(
        adapters={"groq": groq},
        mode="routed",
        allow_cloud_llm_default=False,
        enable_discovery=True,
    )
    with pytest.raises(CloudLlmBlockedError):
        cloud_only.complete(
            LlmRequest(
                role_name="planner",
                org_id="org-priv",
                messages=(LlmMessage(role="user", content="hello"),),
            ),
            allow_cloud_llm=False,
        )

    # Clear override & verify manual override switch tracking on local model.
    router.registry.set_override("planner", None, None)
    router.registry.set_override("planner", "ollama", "local-verified", reason="prefer local-v")
    resp2 = router.complete(
        LlmRequest(
            role_name="planner",
            org_id="org-priv",
            messages=(LlmMessage(role="user", content="second call"),),
        ),
        allow_cloud_llm=False,
    )
    assert resp2.model == "local-verified"
    assert any(
        sw.reason == "manual_override" and sw.toModel == "local-verified"
        for sw in router.registry.recent_switches()
    )


def test_investigator_records_switches_and_survives_total_model_outage(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.agents import IncidentInvestigator, InvestigationInput

    end = datetime(2026, 12, 30, 12, 0, 0, tzinfo=UTC)
    start = end - timedelta(minutes=15)

    # 1. Failover during investigation records modelSwitches on InvestigationResult.
    monkeypatch.setenv("MODEL_CHAIN_DEFAULT", "groq:retired-404,ollama:local-ok")
    groq = _ScriptedModelAdapter(
        "groq",
        outcomes_by_model={
            "retired-404": [
                LlmProviderError("404", provider="groq", status_code=404, retryable=False)
            ]
        },
    )
    ollama = _ScriptedModelAdapter("ollama")
    router = LlmRouter(
        adapters={"groq": groq, "ollama": ollama},
        mode="routed",
        allow_cloud_llm_default=True,
        max_retries=0,
        enable_discovery=False,
    )
    inp = InvestigationInput(
        orgId="org-inv",
        incidentId="inc-failover-1",
        title="Checkout latency spike",
        services=["checkout"],
        timeRange=TimeRange(start=start, end=end),
        allowCloudLlm=True,
        alerts=[{"service": "checkout", "severity": "critical", "startsAt": start.isoformat()}],
        metrics={"checkout": {"error_rate": 0.4, "latency_p95": 1500.0}},
        logs={"checkout": ["ERROR upstream timeout"]},
    )
    res = IncidentInvestigator(router=router).run(inp)
    assert res.verdict == "fault"
    assert len(res.modelSwitches) >= 1
    assert res.modelSwitches[0]["reason"] == "retired_404"
    assert res.modelSwitches[0]["toModel"] == "local-ok"

    # 2. Total model outage + missing telemetry -> safe inconclusive, never crashes.
    monkeypatch.setenv("MODEL_CHAIN_DEFAULT", "ollama:dead-local")
    dead_ollama = _ScriptedModelAdapter(
        "ollama",
        responder=lambda _req, _m: LlmProviderError(
            "503 down", provider="ollama", status_code=503, retryable=False
        ),
    )
    outage_router = LlmRouter(
        adapters={"ollama": dead_ollama},
        mode="ollama",
        max_retries=0,
        enable_discovery=False,
    )
    inp_degraded = InvestigationInput(
        orgId="org-inv",
        incidentId="inc-outage-safe",
        title="Total outage",
        services=["checkout"],
        timeRange=TimeRange(start=start, end=end),
        missingSignals=["prometheus", "loki"],
    )
    res_outage = IncidentInvestigator(router=outage_router).run(inp_degraded)
    assert res_outage.verdict == "inconclusive"
    assert res_outage.inconclusive is True


def test_internal_models_and_knowledge_ingest_endpoints(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from fastapi.testclient import TestClient

    from app.main import app
    from app.rag.embed import OfflineTestEmbedder
    from app.rag.retrieve import KnowledgeStore

    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", "w5-test-secret")
    monkeypatch.setenv("MODEL_CHAIN_PLANNER", "groq:g-chat-1,ollama:o-chat-1")

    groq = _ScriptedModelAdapter(
        "groq",
        catalog=[{"id": "g-chat-1", "active": True}, {"id": "g-chat-2", "active": True}],
        responder=_good_probe_responder(good_models={"g-chat-1", "g-chat-2"}),
    )
    ollama = _ScriptedModelAdapter(
        "ollama",
        catalog=[{"id": "o-chat-1"}],
        responder=_good_probe_responder(good_models={"o-chat-1"}),
    )
    store = KnowledgeStore(
        url=":memory:",
        collection_name="test_w5_ingest",
        embedder=OfflineTestEmbedder(),
    )
    app.state.knowledge_store = store
    app.state.llm_router = LlmRouter(
        adapters={"groq": groq, "ollama": ollama},
        mode="routed",
        allow_cloud_llm_default=True,
    )

    client = TestClient(app)
    headers = {"Authorization": "Bearer w5-test-secret"}

    # Auth guard enforced on all new endpoints
    assert client.get("/internal/models/health").status_code == 401
    assert client.post("/internal/models/sync").status_code == 401
    assert client.post("/internal/models/test", json={}).status_code == 401
    assert client.post("/internal/models/override", json={}).status_code == 401
    assert client.post("/internal/knowledge/ingest", json={}).status_code == 401

    # Sync + health
    r_sync = client.post("/internal/models/sync", headers=headers)
    assert r_sync.status_code == 200
    assert r_sync.json()["catalogLastSyncedAt"] is not None

    r_health = client.get("/internal/models/health", headers=headers)
    assert r_health.status_code == 200
    assert "planner" in r_health.json()["roleLists"]

    # 3-gate test endpoint
    r_test = client.post(
        "/internal/models/test",
        headers=headers,
        json={"provider": "groq", "model": "g-chat-2", "role": "planner"},
    )
    assert r_test.status_code == 200
    assert r_test.json()["probe"]["verified"] is True

    # Override endpoint
    r_ov = client.post(
        "/internal/models/override",
        headers=headers,
        json={"role": "planner", "provider": "ollama", "model": "o-chat-1", "reason": "pin"},
    )
    assert r_ov.status_code == 200
    assert r_ov.json()["overrides"]["planner"]["model"] == "o-chat-1"

    # Knowledge ingest endpoint (redacts secret + isolates by orgId)
    secret = "nvapi-DO_NOT_INDEX_SECRET_123456"  # noqa: S105
    r_ing = client.post(
        "/internal/knowledge/ingest",
        headers=headers,
        json={
            "orgId": "org-a",
            "docId": "fb-doc-1",
            "title": "Payment pool mitigation",
            "service": "payment",
            "kind": "play_notes",
            "tags": ["feedback", "verified"],
            "content": f"Root cause confirmed: pool timeout with key={secret}. Rollback fixed it.",
        },
    )
    assert r_ing.status_code == 200
    assert r_ing.json()["chunkCount"] >= 1
    assert store.count(org_id="org-a") >= 1
    assert store.count(org_id="org-b") == 0
    hits_a = store.search("pool timeout rollback", org_id="org-a", top_k=3)
    assert hits_a and secret not in hits_a[0].text
    assert store.search("pool timeout rollback", org_id="org-b", top_k=3) == []

    app.state.knowledge_store = None
    app.state.llm_router = None
