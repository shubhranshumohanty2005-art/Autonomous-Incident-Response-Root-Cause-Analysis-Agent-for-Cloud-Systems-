"""Tenant-isolated LLM response cache keyed strictly by ``org_id`` + prompt hash."""

from __future__ import annotations

import hashlib
import json
import threading
import time
from abc import ABC, abstractmethod
from dataclasses import asdict
from typing import Any

from .base import LlmResponse, LlmUsage


def build_cache_key(
    *,
    org_id: str,
    provider: str,
    role_name: str,
    prompt_hash: str,
    model: str = "",
) -> str:
    """Build a strictly org-scoped cache key; rejects blank ``org_id``."""
    clean_org = org_id.strip()
    if not clean_org:
        raise ValueError("org_id is required for LLM response cache isolation")
    org_digest = hashlib.sha256(clean_org.encode("utf-8")).hexdigest()[:16]
    return f"opspilot:ai:cache:{org_digest}:{provider}:{role_name}:{model}:{prompt_hash}"


def _serialize(resp: LlmResponse) -> str:
    payload = asdict(resp)
    payload["cached"] = True
    return json.dumps(payload, sort_keys=True)


def _deserialize(raw: str | bytes) -> LlmResponse | None:
    try:
        text = raw.decode("utf-8") if isinstance(raw, bytes) else raw
        data = json.loads(text)
        usage_raw = data.get("usage") or {}
        return LlmResponse(
            provider=data["provider"],
            model=str(data["model"]),
            content=str(data["content"]),
            usage=LlmUsage(
                prompt_tokens=int(usage_raw.get("prompt_tokens", 0)),
                completion_tokens=int(usage_raw.get("completion_tokens", 0)),
                total_tokens=int(usage_raw.get("total_tokens", 0)),
            ),
            latency_ms=int(data.get("latency_ms", 0)),
            cached=True,
            raw_finish_reason=data.get("raw_finish_reason"),
        )
    except (ValueError, KeyError, TypeError):
        return None


class ResponseCache(ABC):
    """Abstract response cache always scoped by ``org_id``."""

    @abstractmethod
    def get(self, key: str) -> LlmResponse | None: ...

    @abstractmethod
    def set(self, key: str, response: LlmResponse, *, ttl_seconds: int = 300) -> None: ...


class InMemoryResponseCache(ResponseCache):
    """TTL-aware thread-safe in-memory response cache."""

    def __init__(self, *, max_entries: int = 512, clock: Any | None = None) -> None:
        self._max_entries = max_entries
        self._clock = clock or time.monotonic
        self._lock = threading.Lock()
        self._store: dict[str, tuple[float, str]] = {}

    def get(self, key: str) -> LlmResponse | None:
        now = float(self._clock())
        with self._lock:
            entry = self._store.get(key)
            if entry is None:
                return None
            expires_at, raw = entry
            if now >= expires_at:
                self._store.pop(key, None)
                return None
            return _deserialize(raw)

    def set(self, key: str, response: LlmResponse, *, ttl_seconds: int = 300) -> None:
        if ttl_seconds <= 0:
            return
        now = float(self._clock())
        with self._lock:
            if len(self._store) >= self._max_entries:
                expired = [k for k, (exp, _) in self._store.items() if now >= exp]
                for k in expired:
                    self._store.pop(k, None)
                if len(self._store) >= self._max_entries:
                    oldest_key = next(iter(self._store))
                    self._store.pop(oldest_key, None)
            self._store[key] = (now + ttl_seconds, _serialize(response))


class RedisResponseCache(ResponseCache):
    """Tenant-isolated Redis response cache using ``GET`` / ``SETEX``."""

    def __init__(self, redis_client: Any) -> None:
        self._redis = redis_client

    def get(self, key: str) -> LlmResponse | None:
        raw = self._redis.get(key)
        if raw is None:
            return None
        return _deserialize(raw)

    def set(self, key: str, response: LlmResponse, *, ttl_seconds: int = 300) -> None:
        if ttl_seconds <= 0:
            return
        self._redis.setex(key, ttl_seconds, _serialize(response))
