"""OpsPilot LLM provider layer with role-based routing, failover, cache & rate limiting."""

from .base import (
    CLOUD_PROVIDERS,
    LOCAL_PROVIDERS,
    CloudLlmBlockedError,
    LlmMessage,
    LlmProviderAdapter,
    LlmProviderError,
    LlmProviderName,
    LlmRequest,
    LlmResponse,
    LlmUsage,
    RateLimitExceededError,
    TokenBudgetExceededError,
    parse_retry_after,
)
from .cache import InMemoryResponseCache, RedisResponseCache, ResponseCache, build_cache_key
from .groq import GroqAdapter
from .nvidia import NvidiaAdapter
from .ollama import OllamaAdapter
from .rate_limiter import InMemoryRateLimiter, RateLimitDecision, RateLimiter, RedisRateLimiter
from .recorded import RecordedAdapter
from .router import CircuitBreaker, LlmRouter, TokenBudget, UsageLogEntry
from .structured import StructuredOutputResult, complete_structured, extract_json_object

__all__ = [
    "CLOUD_PROVIDERS",
    "LOCAL_PROVIDERS",
    "CircuitBreaker",
    "CloudLlmBlockedError",
    "GroqAdapter",
    "InMemoryRateLimiter",
    "InMemoryResponseCache",
    "LlmMessage",
    "LlmProviderAdapter",
    "LlmProviderError",
    "LlmProviderName",
    "LlmRequest",
    "LlmResponse",
    "LlmRouter",
    "LlmUsage",
    "NvidiaAdapter",
    "OllamaAdapter",
    "RateLimitDecision",
    "RateLimitExceededError",
    "RateLimiter",
    "RecordedAdapter",
    "RedisRateLimiter",
    "RedisResponseCache",
    "ResponseCache",
    "StructuredOutputResult",
    "TokenBudget",
    "TokenBudgetExceededError",
    "UsageLogEntry",
    "build_cache_key",
    "complete_structured",
    "extract_json_object",
    "parse_retry_after",
]
