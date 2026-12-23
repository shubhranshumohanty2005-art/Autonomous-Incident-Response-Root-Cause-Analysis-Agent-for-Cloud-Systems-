"""Role-based LLM router with policy enforcement, redaction, failover, retries & breaker."""

from __future__ import annotations

import logging
import os
import threading
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass

from app.guardrails.redactor import redact_text

from .base import (
    CLOUD_PROVIDERS,
    CloudLlmBlockedError,
    LlmMessage,
    LlmProviderAdapter,
    LlmProviderError,
    LlmProviderName,
    LlmRequest,
    LlmResponse,
    RateLimitExceededError,
    TokenBudgetExceededError,
)
from .cache import InMemoryResponseCache, ResponseCache, build_cache_key
from .groq import GroqAdapter
from .nvidia import NvidiaAdapter
from .ollama import OllamaAdapter
from .rate_limiter import InMemoryRateLimiter, RateLimiter
from .recorded import RecordedAdapter

logger = logging.getLogger("opspilot.ai.llm.router")

FAST_ROLES: frozenset[str] = frozenset({"planner", "logs", "metrics", "traces", "chat"})
HEAVY_ROLES: frozenset[str] = frozenset({"code_change", "synthesizer", "critic", "postmortem"})

DEFAULT_FAST_ORDER: tuple[LlmProviderName, ...] = ("groq", "nvidia", "ollama")
DEFAULT_HEAVY_ORDER: tuple[LlmProviderName, ...] = ("nvidia", "groq", "ollama")
LOCAL_ONLY_ORDER: tuple[LlmProviderName, ...] = ("ollama",)


@dataclass
class TokenBudget:
    """Thread-safe per-investigation token budget."""

    max_tokens: int = 32_000
    used_tokens: int = 0

    def remaining(self) -> int:
        return max(0, self.max_tokens - self.used_tokens)

    def ensure_available(self, estimated: int = 1) -> None:
        if self.used_tokens + max(0, estimated) > self.max_tokens:
            raise TokenBudgetExceededError(
                f"Token budget exceeded ({self.used_tokens}/{self.max_tokens} used)"
            )

    def consume(self, tokens: int) -> None:
        self.used_tokens += max(0, tokens)


@dataclass
class _CircuitState:
    consecutive_failures: int = 0
    opened_until: float = 0.0


class CircuitBreaker:
    """Simple closed/open/half-open circuit breaker per LLM provider."""

    def __init__(
        self,
        *,
        failure_threshold: int = 3,
        recovery_seconds: float = 30.0,
        clock: Callable[[], float] | None = None,
    ) -> None:
        self.failure_threshold = failure_threshold
        self.recovery_seconds = recovery_seconds
        self._clock = clock or time.monotonic
        self._lock = threading.Lock()
        self._states: dict[str, _CircuitState] = {}

    def allow(self, provider: str) -> bool:
        now = self._clock()
        with self._lock:
            state = self._states.get(provider)
            if state is None:
                return True
            if state.opened_until > now:
                return False
            return True

    def is_open(self, provider: str) -> bool:
        return not self.allow(provider)

    def record_success(self, provider: str) -> None:
        with self._lock:
            self._states[provider] = _CircuitState(consecutive_failures=0, opened_until=0.0)

    def record_failure(self, provider: str) -> None:
        now = self._clock()
        with self._lock:
            state = self._states.setdefault(provider, _CircuitState())
            state.consecutive_failures += 1
            if state.consecutive_failures >= self.failure_threshold:
                state.opened_until = now + self.recovery_seconds


@dataclass(frozen=True)
class UsageLogEntry:
    """Non-sensitive usage telemetry record (never contains prompts or API keys)."""

    org_id: str
    investigation_id: str | None
    role_name: str
    provider: str
    model: str
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    latency_ms: int
    cached: bool
    status: str


class LlmRouter:
    """Routes requests across Ollama / Groq / NVIDIA / Recorded with full guardrails."""

    def __init__(
        self,
        *,
        adapters: dict[str, LlmProviderAdapter] | None = None,
        rate_limiter: RateLimiter | None = None,
        cache: ResponseCache | None = None,
        circuit_breaker: CircuitBreaker | None = None,
        mode: str | None = None,
        allow_cloud_llm_default: bool | None = None,
        max_retries: int = 2,
        base_backoff_seconds: float = 0.25,
        max_backoff_seconds: float = 8.0,
        cache_ttl_seconds: int = 300,
        default_token_budget: int = 32_000,
        sleep_fn: Callable[[float], None] | None = None,
    ) -> None:
        self.mode = (mode or os.getenv("LLM_MODE") or "ollama").strip().lower()
        if allow_cloud_llm_default is None:
            env_cloud = os.getenv("ALLOW_CLOUD_LLM", "false").strip().lower()
            self.allow_cloud_llm_default = env_cloud in {"1", "true", "yes"}
        else:
            self.allow_cloud_llm_default = allow_cloud_llm_default

        if adapters is not None:
            self.adapters = dict(adapters)
        else:
            self.adapters = {
                "ollama": OllamaAdapter(),
                "groq": GroqAdapter(),
                "nvidia": NvidiaAdapter(),
                "recorded": RecordedAdapter(),
            }

        self.rate_limiter = rate_limiter or InMemoryRateLimiter(requests_per_minute=60)
        self.cache = cache or InMemoryResponseCache()
        self.circuit_breaker = circuit_breaker or CircuitBreaker()
        self.max_retries = max(0, max_retries)
        self.base_backoff_seconds = base_backoff_seconds
        self.max_backoff_seconds = max_backoff_seconds
        self.cache_ttl_seconds = cache_ttl_seconds
        self.default_token_budget = default_token_budget
        self._sleep = sleep_fn or time.sleep
        self._budgets: dict[str, TokenBudget] = {}
        self._lock = threading.Lock()
        self.usage_log: list[UsageLogEntry] = []

    def get_budget(self, budget_id: str, *, max_tokens: int | None = None) -> TokenBudget:
        with self._lock:
            existing = self._budgets.get(budget_id)
            if existing is None:
                existing = TokenBudget(max_tokens=max_tokens or self.default_token_budget)
                self._budgets[budget_id] = existing
            return existing

    def _redact_request(
        self,
        request: LlmRequest,
        custom_redaction_patterns: Sequence[str],
    ) -> LlmRequest:
        redacted_messages = tuple(
            LlmMessage(
                role=m.role,
                content=redact_text(m.content, custom_redaction_patterns).text,
            )
            for m in request.messages
        )
        return LlmRequest(
            role_name=request.role_name,
            messages=redacted_messages,
            org_id=request.org_id,
            model=request.model,
            temperature=request.temperature,
            max_tokens=request.max_tokens,
            timeout_seconds=request.timeout_seconds,
            response_format_json=request.response_format_json,
            investigation_id=request.investigation_id,
            metadata=request.metadata,
        )

    def candidate_providers(
        self,
        role_name: str,
        *,
        allow_cloud_llm: bool,
    ) -> list[LlmProviderName]:
        """Resolve ordered failover list respecting role tier and org cloud policy."""
        if self.mode == "recorded":
            return ["recorded"]

        if self.mode == "ollama" or not allow_cloud_llm:
            order: list[LlmProviderName] = list(LOCAL_ONLY_ORDER)
        elif role_name in HEAVY_ROLES:
            order = list(DEFAULT_HEAVY_ORDER)
        else:
            order = list(DEFAULT_FAST_ORDER)

        if self.mode in {"groq", "nvidia"} and allow_cloud_llm:
            preferred: LlmProviderName = "groq" if self.mode == "groq" else "nvidia"
            order = [preferred] + [p for p in order if p != preferred]

        if not allow_cloud_llm:
            order = [p for p in order if p not in CLOUD_PROVIDERS]

        return order

    def _record_usage(
        self,
        request: LlmRequest,
        response: LlmResponse | None,
        *,
        provider: str,
        model: str,
        status: str,
    ) -> None:
        entry = UsageLogEntry(
            org_id=request.org_id,
            investigation_id=request.investigation_id,
            role_name=request.role_name,
            provider=provider,
            model=model,
            prompt_tokens=response.usage.prompt_tokens if response else 0,
            completion_tokens=response.usage.completion_tokens if response else 0,
            total_tokens=response.usage.total_tokens if response else 0,
            latency_ms=response.latency_ms if response else 0,
            cached=response.cached if response else False,
            status=status,
        )
        with self._lock:
            self.usage_log.append(entry)
        # Never log prompt contents, messages, metadata, or API keys.
        logger.info(
            "llm_usage org=%s inv=%s role=%s provider=%s model=%s tokens=%d latency_ms=%d "
            "cached=%s status=%s",
            entry.org_id,
            entry.investigation_id or "-",
            entry.role_name,
            entry.provider,
            entry.model,
            entry.total_tokens,
            entry.latency_ms,
            entry.cached,
            entry.status,
        )

    def complete(
        self,
        request: LlmRequest,
        *,
        allow_cloud_llm: bool | None = None,
        custom_redaction_patterns: Sequence[str] = (),
        budget_id: str | None = None,
        use_cache: bool = True,
    ) -> LlmResponse:
        """Execute a redacted, policy-checked, rate-limited, cached, retried LLM call."""
        clean_org = request.org_id.strip()
        if not clean_org:
            raise ValueError("org_id is required on every LlmRequest")

        effective_allow_cloud = (
            self.allow_cloud_llm_default if allow_cloud_llm is None else allow_cloud_llm
        )

        # Defense-in-depth: redact BEFORE hashing, caching, or egress to ANY provider.
        safe_request = self._redact_request(request, custom_redaction_patterns)

        # Enforce per-investigation token budget before calling any provider.
        active_budget_id = budget_id or safe_request.investigation_id
        budget = self.get_budget(active_budget_id) if active_budget_id else None
        if budget is not None:
            budget.ensure_available(estimated=1)

        candidates = self.candidate_providers(
            safe_request.role_name,
            allow_cloud_llm=effective_allow_cloud,
        )
        if not candidates:
            raise CloudLlmBlockedError()

        last_error: Exception | None = None
        prompt_hash = safe_request.prompt_hash()

        for provider_name in candidates:
            adapter = self.adapters.get(provider_name)
            if adapter is None:
                continue
            if not effective_allow_cloud and adapter.is_cloud:
                last_error = CloudLlmBlockedError(
                    f"Cloud provider '{provider_name}' blocked for org '{clean_org}'"
                )
                continue
            if not adapter.is_configured():
                continue
            if not self.circuit_breaker.allow(provider_name):
                last_error = LlmProviderError(
                    f"Circuit open for provider '{provider_name}'",
                    provider=provider_name,
                    retryable=True,
                )
                continue

            cache_key = build_cache_key(
                org_id=clean_org,
                provider=provider_name,
                role_name=safe_request.role_name,
                prompt_hash=prompt_hash,
                model=safe_request.model or adapter.default_model,
            )
            if use_cache:
                cached_resp = self.cache.get(cache_key)
                if cached_resp is not None:
                    self._record_usage(
                        safe_request,
                        cached_resp,
                        provider=provider_name,
                        model=cached_resp.model,
                        status="cache_hit",
                    )
                    return cached_resp

            rl_key = f"{clean_org}:{provider_name}"
            rl_decision = self.rate_limiter.check(rl_key)
            if not rl_decision.allowed:
                last_error = RateLimitExceededError(
                    f"Rate limit exceeded for {provider_name}",
                    provider=provider_name,
                    retry_after_seconds=rl_decision.retry_after_seconds,
                )
                self._record_usage(
                    safe_request,
                    None,
                    provider=provider_name,
                    model=safe_request.model or adapter.default_model,
                    status="rate_limited",
                )
                continue

            for attempt in range(self.max_retries + 1):
                try:
                    response = adapter.complete(safe_request)
                    self.circuit_breaker.record_success(provider_name)
                    if budget is not None:
                        budget.consume(response.usage.total_tokens)
                    if use_cache:
                        self.cache.set(cache_key, response, ttl_seconds=self.cache_ttl_seconds)
                    self._record_usage(
                        safe_request,
                        response,
                        provider=provider_name,
                        model=response.model,
                        status="ok",
                    )
                    return response
                except LlmProviderError as exc:
                    last_error = exc
                    self.circuit_breaker.record_failure(provider_name)
                    self._record_usage(
                        safe_request,
                        None,
                        provider=provider_name,
                        model=safe_request.model or adapter.default_model,
                        status=f"error_{exc.status_code or 'transport'}",
                    )
                    if not exc.retryable or attempt >= self.max_retries:
                        break
                    delay = (
                        exc.retry_after_seconds
                        if exc.retry_after_seconds is not None
                        else min(
                            self.max_backoff_seconds,
                            self.base_backoff_seconds * (2**attempt),
                        )
                    )
                    if delay > 0:
                        self._sleep(min(delay, self.max_backoff_seconds))

        if last_error is not None:
            raise last_error
        if not effective_allow_cloud:
            raise CloudLlmBlockedError(
                "No allowed local LLM provider is configured while allow_cloud_llm=False"
            )
        raise LlmProviderError(
            f"No configured LLM provider available for role '{safe_request.role_name}'",
            provider="router",
            retryable=False,
        )
