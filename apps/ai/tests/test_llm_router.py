"""Tests for LLM router, failover, Retry-After, circuit breaker, cache, rate limiter & schema."""

from __future__ import annotations

import logging
import subprocess
import sys
from pathlib import Path

import pytest
from pydantic import BaseModel

from app.llm import (
    CircuitBreaker,
    CloudLlmBlockedError,
    InMemoryRateLimiter,
    InMemoryResponseCache,
    LlmMessage,
    LlmProviderAdapter,
    LlmProviderError,
    LlmProviderName,
    LlmRequest,
    LlmResponse,
    LlmRouter,
    LlmUsage,
    RecordedAdapter,
    RedisRateLimiter,
    RedisResponseCache,
    TokenBudgetExceededError,
    complete_structured,
    parse_retry_after,
)

REPO_ROOT = Path(__file__).resolve().parents[3]


class _FakeAdapter(LlmProviderAdapter):
    def __init__(
        self,
        name: LlmProviderName,
        outcomes: list[LlmResponse | Exception],
        *,
        configured: bool = True,
    ) -> None:
        self._name = name
        self._outcomes = list(outcomes)
        self._configured = configured
        self.calls: list[LlmRequest] = []

    @property
    def name(self) -> LlmProviderName:
        return self._name

    @property
    def default_model(self) -> str:
        return f"{self._name}-model"

    def is_configured(self) -> bool:
        return self._configured

    def complete(self, request: LlmRequest) -> LlmResponse:
        self.calls.append(request)
        if not self._outcomes:
            return LlmResponse(
                provider=self._name,
                model=self.default_model,
                content=f"ok-from-{self._name}",
                usage=LlmUsage(prompt_tokens=10, completion_tokens=5, total_tokens=15),
                latency_ms=12,
            )
        nxt = self._outcomes.pop(0)
        if isinstance(nxt, Exception):
            raise nxt
        return nxt


class _FakeRedis:
    def __init__(self) -> None:
        self.kv: dict[str, str] = {}
        self.counts: dict[str, int] = {}
        self.ttls: dict[str, int] = {}

    def incrby(self, key: str, amount: int) -> int:
        val = self.counts.get(key, 0) + amount
        self.counts[key] = val
        return val

    def expire(self, key: str, seconds: int) -> bool:
        self.ttls[key] = seconds
        return True

    def ttl(self, key: str) -> int:
        return self.ttls.get(key, 60)

    def get(self, key: str) -> str | None:
        return self.kv.get(key)

    def setex(self, key: str, seconds: int, value: str) -> bool:
        self.kv[key] = value
        self.ttls[key] = seconds
        return True


def test_role_based_routing_and_allow_cloud_llm_block() -> None:
    groq = _FakeAdapter("groq", [])
    nvidia = _FakeAdapter("nvidia", [])
    ollama = _FakeAdapter("ollama", [])

    router = LlmRouter(
        adapters={"groq": groq, "nvidia": nvidia, "ollama": ollama},
        mode="routed",
        allow_cloud_llm_default=True,
    )
    assert router.candidate_providers("planner", allow_cloud_llm=True)[0] == "groq"
    assert router.candidate_providers("logs", allow_cloud_llm=True)[0] == "groq"
    assert router.candidate_providers("synthesizer", allow_cloud_llm=True)[0] == "nvidia"
    assert router.candidate_providers("critic", allow_cloud_llm=True)[0] == "nvidia"
    assert router.candidate_providers("postmortem", allow_cloud_llm=True)[0] == "nvidia"

    # allow_cloud_llm=False MUST block cloud providers and route only to Ollama.
    resp = router.complete(
        LlmRequest(
            role_name="synthesizer",
            org_id="org-private",
            messages=(LlmMessage(role="user", content="Analyze checkout"),),
        ),
        allow_cloud_llm=False,
    )
    assert resp.provider == "ollama"
    assert len(groq.calls) == 0
    assert len(nvidia.calls) == 0
    assert len(ollama.calls) == 1

    # When no local provider is configured and allow_cloud_llm=False -> CloudLlmBlockedError.
    cloud_only_router = LlmRouter(
        adapters={"groq": groq, "nvidia": nvidia},
        mode="routed",
        allow_cloud_llm_default=False,
    )
    with pytest.raises(CloudLlmBlockedError):
        cloud_only_router.complete(
            LlmRequest(
                role_name="chat",
                org_id="org-private",
                messages=(LlmMessage(role="user", content="hi"),),
            ),
            allow_cloud_llm=False,
        )


def test_failover_retry_after_and_usage_logging_no_secrets(
    caplog: pytest.LogCaptureFixture,
) -> None:
    sleeps: list[float] = []
    groq = _FakeAdapter(
        "groq",
        [
            LlmProviderError(
                "rate limited",
                provider="groq",
                status_code=429,
                retry_after_seconds=2.5,
                retryable=True,
            ),
            LlmProviderError(
                "still down",
                provider="groq",
                status_code=503,
                retryable=True,
            ),
        ],
    )
    nvidia = _FakeAdapter("nvidia", [])
    router = LlmRouter(
        adapters={"groq": groq, "nvidia": nvidia},
        mode="routed",
        allow_cloud_llm_default=True,
        max_retries=1,
        sleep_fn=sleeps.append,
    )
    seeded_key = "nvapi-SUPERSECRETKEY987654321"
    with caplog.at_level(logging.INFO, logger="opspilot.ai.llm.router"):
        resp = router.complete(
            LlmRequest(
                role_name="logs",
                org_id="org-1",
                messages=(LlmMessage(role="user", content=f"error token={seeded_key}"),),
            )
        )
    assert resp.provider == "nvidia"
    assert sleeps == [2.5]
    assert parse_retry_after("3.2") == 3.2
    assert parse_retry_after("invalid") is None
    assert seeded_key not in caplog.text
    assert seeded_key not in nvidia.calls[0].messages[0].content


def test_circuit_breaker_opens_and_skips_failing_provider() -> None:
    now = [100.0]
    cb = CircuitBreaker(failure_threshold=2, recovery_seconds=30.0, clock=lambda: now[0])
    groq = _FakeAdapter(
        "groq",
        [
            LlmProviderError("boom", provider="groq", status_code=500, retryable=False),
            LlmProviderError("boom", provider="groq", status_code=500, retryable=False),
        ],
    )
    ollama = _FakeAdapter("ollama", [])
    router = LlmRouter(
        adapters={"groq": groq, "ollama": ollama},
        circuit_breaker=cb,
        mode="routed",
        allow_cloud_llm_default=True,
        max_retries=0,
    )
    for i in range(2):
        r = router.complete(
            LlmRequest(
                role_name="chat",
                org_id="org-cb",
                messages=(LlmMessage(role="user", content=f"msg {i}"),),
            ),
            use_cache=False,
        )
        assert r.provider == "ollama"

    assert cb.is_open("groq") is True
    # Third call skips groq immediately without incrementing groq.calls.
    r3 = router.complete(
        LlmRequest(
            role_name="chat",
            org_id="org-cb",
            messages=(LlmMessage(role="user", content="msg 2"),),
        ),
        use_cache=False,
    )
    assert r3.provider == "ollama"
    assert len(groq.calls) == 2

    # After recovery window, breaker half-opens.
    now[0] += 31.0
    assert cb.allow("groq") is True


def test_rate_limiter_cache_isolation_and_token_budget() -> None:
    fake_redis = _FakeRedis()
    mem_rl = InMemoryRateLimiter(requests_per_minute=2, burst=2)
    assert mem_rl.check("org1:groq").allowed is True
    assert mem_rl.check("org1:groq").allowed is True
    blocked = mem_rl.check("org1:groq")
    assert blocked.allowed is False
    assert blocked.retry_after_seconds > 0

    redis_rl = RedisRateLimiter(fake_redis, requests_per_minute=1)
    assert redis_rl.check("org1:groq").allowed is True
    assert redis_rl.check("org1:groq").allowed is False

    # Response cache strictly isolated by org_id.
    adapter = _FakeAdapter("recorded", [])
    redis_cache = RedisResponseCache(fake_redis)
    router = LlmRouter(adapters={"recorded": adapter}, mode="recorded", cache=redis_cache)
    req_a = LlmRequest(
        role_name="chat",
        org_id="org-a",
        messages=(LlmMessage(role="user", content="same question"),),
    )
    req_b = LlmRequest(
        role_name="chat",
        org_id="org-b",
        messages=(LlmMessage(role="user", content="same question"),),
    )
    first_a = router.complete(req_a)
    second_a = router.complete(req_a)
    first_b = router.complete(req_b)
    assert first_a.cached is False
    assert second_a.cached is True
    assert first_b.cached is False
    assert len(adapter.calls) == 2

    # Per-investigation token budget enforced.
    router.get_budget("inv-tight", max_tokens=10)
    router.complete(req_a, budget_id="inv-tight", use_cache=False)  # consumes 15
    with pytest.raises(TokenBudgetExceededError):
        router.complete(req_a, budget_id="inv-tight", use_cache=False)

    # In-memory cache works cleanly too.
    assert InMemoryResponseCache().get("missing") is None


def test_structured_output_repair_pass_and_inconclusive_fallback() -> None:
    class Finding(BaseModel):
        culprit: str
        confidence: float

    # Case 1: invalid first response, repaired on 1 automatic retry.
    seq = iter(["not json at all", '{"culprit": "checkout", "confidence": 0.85}'])
    adapter_ok = RecordedAdapter(responder=lambda _req: next(seq))
    router_ok = LlmRouter(adapters={"recorded": adapter_ok}, mode="recorded")
    res_ok = complete_structured(
        router_ok,
        LlmRequest(
            role_name="synthesizer",
            org_id="org-1",
            messages=(LlmMessage(role="user", content="summarize"),),
        ),
        Finding,
    )
    assert res_ok.ok is True
    assert res_ok.repaired is True
    assert res_ok.inconclusive is False
    assert res_ok.data is not None and res_ok.data.culprit == "checkout"

    # Case 2: fails both initial and repair pass -> safe inconclusive.
    adapter_bad = RecordedAdapter(responder=lambda _req: "still broken")
    router_bad = LlmRouter(adapters={"recorded": adapter_bad}, mode="recorded")
    res_bad = complete_structured(
        router_bad,
        LlmRequest(
            role_name="synthesizer",
            org_id="org-1",
            messages=(LlmMessage(role="user", content="summarize"),),
        ),
        Finding,
    )
    assert res_bad.ok is False
    assert res_bad.inconclusive is True
    assert res_bad.repaired is True
    assert len(adapter_bad.calls) == 2


def test_list_models_cli_never_prints_api_keys() -> None:
    script = REPO_ROOT / "scripts" / "list_models.py"
    env = {
        "GROQ_API_KEY": "gsk_DO_NOT_PRINT_THIS_SECRET_KEY_1234",
        "NVIDIA_API_KEY": "nvapi-DO_NOT_PRINT_THIS_SECRET_KEY_5678",
        "OLLAMA_BASE_URL": "http://127.0.0.1:1",
        "GROQ_BASE_URL": "http://127.0.0.1:1",
        "NVIDIA_BASE_URL": "http://127.0.0.1:1",
        "SYSTEMROOT": "C:\\Windows",
    }
    proc = subprocess.run(  # noqa: S603
        [sys.executable, str(script), "--timeout", "0.5"],
        capture_output=True,
        text=True,
        env=env,
        timeout=15,
        check=False,
    )
    combined = proc.stdout + proc.stderr
    assert "DO_NOT_PRINT_THIS_SECRET_KEY" not in combined
    assert "gsk_" not in combined
    assert "nvapi-" not in combined
