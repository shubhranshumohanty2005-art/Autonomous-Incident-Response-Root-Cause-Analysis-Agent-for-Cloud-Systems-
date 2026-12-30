"""Base interfaces and types for OpsPilot LLM provider adapters."""

from __future__ import annotations

import hashlib
import json
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Literal

LlmProviderName = Literal["ollama", "groq", "nvidia", "recorded"]
CLOUD_PROVIDERS: frozenset[str] = frozenset({"groq", "nvidia"})
LOCAL_PROVIDERS: frozenset[str] = frozenset({"ollama", "recorded"})


class LlmProviderError(RuntimeError):
    """Typed error raised by LLM adapters with retry/failover metadata."""

    def __init__(
        self,
        message: str,
        *,
        provider: str,
        status_code: int | None = None,
        retry_after_seconds: float | None = None,
        retryable: bool = True,
        is_timeout: bool = False,
    ) -> None:
        super().__init__(message)
        self.provider = provider
        self.status_code = status_code
        self.retry_after_seconds = retry_after_seconds
        self.retryable = retryable
        self.is_timeout = is_timeout


class CloudLlmBlockedError(LlmProviderError):
    """Raised when an organization disables cloud LLM egress (`allow_cloud_llm=False`)."""

    def __init__(
        self,
        message: str = "Cloud LLM providers are disabled for this organization",
    ) -> None:
        super().__init__(message, provider="policy", retryable=False)


class TokenBudgetExceededError(RuntimeError):
    """Raised when an investigation exceeds its configured token budget."""


class RateLimitExceededError(LlmProviderError):
    """Raised when an org/provider rate limiter rejects a request."""

    def __init__(
        self,
        message: str,
        *,
        provider: str,
        retry_after_seconds: float = 1.0,
    ) -> None:
        super().__init__(
            message,
            provider=provider,
            status_code=429,
            retry_after_seconds=retry_after_seconds,
            retryable=True,
        )


@dataclass(frozen=True)
class LlmMessage:
    role: Literal["system", "user", "assistant"]
    content: str


@dataclass(frozen=True)
class LlmRequest:
    """Normalized chat-completion request passed to provider adapters."""

    role_name: str
    messages: tuple[LlmMessage, ...]
    org_id: str
    model: str | None = None
    temperature: float = 0.0
    max_tokens: int = 1024
    timeout_seconds: float = 30.0
    response_format_json: bool = False
    investigation_id: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)

    def prompt_hash(self) -> str:
        """Stable SHA-256 hash of prompt messages and generation settings (never raw secrets)."""
        payload = {
            "role_name": self.role_name,
            "model": self.model or "",
            "temperature": self.temperature,
            "max_tokens": self.max_tokens,
            "response_format_json": self.response_format_json,
            "messages": [{"role": m.role, "content": m.content} for m in self.messages],
        }
        canonical = json.dumps(payload, sort_keys=True, ensure_ascii=True)
        return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class LlmUsage:
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0


@dataclass(frozen=True)
class LlmResponse:
    """Normalized completion response from any LLM provider."""

    provider: LlmProviderName
    model: str
    content: str
    usage: LlmUsage
    latency_ms: int
    cached: bool = False
    raw_finish_reason: str | None = None


def parse_retry_after(header_value: str | None) -> float | None:
    """Parse numeric Retry-After seconds safely (clamped in [0, 60])."""
    if not header_value:
        return None
    cleaned = header_value.strip()
    try:
        seconds = float(cleaned)
    except ValueError:
        return None
    if seconds < 0:
        return 0.0
    return min(seconds, 60.0)


class LlmProviderAdapter(ABC):
    """Abstract adapter for local, cloud, or recorded LLM backends."""

    @property
    @abstractmethod
    def name(self) -> LlmProviderName: ...

    @property
    @abstractmethod
    def default_model(self) -> str: ...

    @property
    def is_cloud(self) -> bool:
        return self.name in CLOUD_PROVIDERS

    @abstractmethod
    def is_configured(self) -> bool: ...

    @abstractmethod
    def complete(self, request: LlmRequest) -> LlmResponse: ...

    def list_models(self, *, timeout_seconds: float = 10.0) -> list[dict[str, Any]]:
        """Query the provider's live model catalog (empty by default for mock/test adapters)."""
        _ = timeout_seconds
        return []
