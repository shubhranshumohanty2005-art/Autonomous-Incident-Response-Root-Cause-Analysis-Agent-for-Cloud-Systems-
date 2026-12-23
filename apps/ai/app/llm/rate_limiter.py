"""In-memory and Redis-backed shared token-bucket / RPM rate limiters."""

from __future__ import annotations

import threading
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class RateLimitDecision:
    allowed: bool
    retry_after_seconds: float = 0.0
    remaining: float = 0.0


class RateLimiter(ABC):
    """Abstract rate limiter scoped by ``(org_id, provider)``."""

    @abstractmethod
    def check(self, key: str, *, cost: float = 1.0) -> RateLimitDecision: ...


class InMemoryRateLimiter(RateLimiter):
    """Thread-safe token-bucket limiter supporting RPM and burst control."""

    def __init__(
        self,
        *,
        requests_per_minute: int = 60,
        burst: int | None = None,
        clock: Any | None = None,
    ) -> None:
        if requests_per_minute <= 0:
            raise ValueError("requests_per_minute must be > 0")
        self.requests_per_minute = requests_per_minute
        self.capacity = float(burst if burst is not None else requests_per_minute)
        self.refill_per_sec = requests_per_minute / 60.0
        self._clock = clock or time.monotonic
        self._lock = threading.Lock()
        self._buckets: dict[str, tuple[float, float]] = {}

    def check(self, key: str, *, cost: float = 1.0) -> RateLimitDecision:
        now = float(self._clock())
        with self._lock:
            tokens, last_ts = self._buckets.get(key, (self.capacity, now))
            elapsed = max(0.0, now - last_ts)
            tokens = min(self.capacity, tokens + elapsed * self.refill_per_sec)
            if tokens >= cost:
                tokens -= cost
                self._buckets[key] = (tokens, now)
                return RateLimitDecision(allowed=True, retry_after_seconds=0.0, remaining=tokens)
            deficit = cost - tokens
            wait_s = deficit / self.refill_per_sec if self.refill_per_sec > 0 else 60.0
            self._buckets[key] = (tokens, now)
            return RateLimitDecision(
                allowed=False,
                retry_after_seconds=round(max(0.01, wait_s), 3),
                remaining=0.0,
            )


class RedisRateLimiter(RateLimiter):
    """Shared fixed-window RPM limiter backed by Redis (safe key scoping).

    Expects a ``redis.Redis``-compatible client exposing ``incr``, ``expire``, and ``ttl``.
    """

    def __init__(
        self,
        redis_client: Any,
        *,
        requests_per_minute: int = 60,
        key_prefix: str = "opspilot:ai:rl",
    ) -> None:
        if requests_per_minute <= 0:
            raise ValueError("requests_per_minute must be > 0")
        self._redis = redis_client
        self.requests_per_minute = requests_per_minute
        self.key_prefix = key_prefix

    def check(self, key: str, *, cost: float = 1.0) -> RateLimitDecision:
        window = int(time.time() // 60)
        redis_key = f"{self.key_prefix}:{key}:{window}"
        increment = max(1, int(cost))
        count = int(self._redis.incrby(redis_key, increment))
        if count == increment:
            self._redis.expire(redis_key, 120)
        if count <= self.requests_per_minute:
            return RateLimitDecision(
                allowed=True,
                retry_after_seconds=0.0,
                remaining=float(self.requests_per_minute - count),
            )
        ttl = int(self._redis.ttl(redis_key))
        retry_after = float(ttl) if ttl > 0 else 60.0
        return RateLimitDecision(
            allowed=False,
            retry_after_seconds=retry_after,
            remaining=0.0,
        )
