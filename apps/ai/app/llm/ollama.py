"""Local Ollama LLM adapter (default offline/privacy-preserving provider)."""

from __future__ import annotations

import os
import time
from typing import Any

import httpx

from .base import (
    LlmProviderAdapter,
    LlmProviderError,
    LlmProviderName,
    LlmRequest,
    LlmResponse,
    LlmUsage,
)

DEFAULT_OLLAMA_BASE_URL = "http://localhost:11434"


class OllamaAdapter(LlmProviderAdapter):
    """Calls a local Ollama instance via ``/api/chat`` (never leaves the host)."""

    def __init__(
        self,
        *,
        base_url: str | None = None,
        model: str | None = None,
        client: httpx.Client | None = None,
    ) -> None:
        raw_url = base_url or os.getenv("OLLAMA_BASE_URL") or DEFAULT_OLLAMA_BASE_URL
        self._base_url = raw_url.rstrip("/")
        self._model = (model if model is not None else os.getenv("OLLAMA_MODEL", "")).strip()
        self._client = client

    @property
    def name(self) -> LlmProviderName:
        return "ollama"

    @property
    def default_model(self) -> str:
        return self._model

    def _resolve_model(self, request: LlmRequest) -> str:
        role_env = f"LLM_MODEL_{request.role_name.upper()}"
        resolved = (
            (request.model or "").strip()
            or os.getenv(role_env, "").strip()
            or self._model
        )
        if not resolved:
            raise LlmProviderError(
                f"Ollama model not configured for role '{request.role_name}'; "
                f"set {role_env} or OLLAMA_MODEL",
                provider=self.name,
                retryable=False,
            )
        return resolved

    def is_configured(self) -> bool:
        return bool(self._base_url)

    def complete(self, request: LlmRequest) -> LlmResponse:
        model = self._resolve_model(request)
        payload: dict[str, Any] = {
            "model": model,
            "messages": [{"role": m.role, "content": m.content} for m in request.messages],
            "stream": False,
            "options": {
                "temperature": request.temperature,
                "num_predict": request.max_tokens,
            },
        }
        if request.response_format_json:
            payload["format"] = "json"

        start = time.perf_counter()
        url = f"{self._base_url}/api/chat"
        try:
            if self._client is not None:
                resp = self._client.post(url, json=payload, timeout=request.timeout_seconds)
            else:
                with httpx.Client() as client:
                    resp = client.post(url, json=payload, timeout=request.timeout_seconds)
        except httpx.TimeoutException as exc:
            raise LlmProviderError(
                "Ollama request timed out",
                provider=self.name,
                retryable=True,
                is_timeout=True,
            ) from exc
        except httpx.HTTPError as exc:
            raise LlmProviderError(
                f"Ollama transport error: {type(exc).__name__}",
                provider=self.name,
                retryable=True,
            ) from exc

        latency_ms = max(0, int((time.perf_counter() - start) * 1000))
        if resp.status_code >= 400:
            raise LlmProviderError(
                f"Ollama returned HTTP {resp.status_code}",
                provider=self.name,
                status_code=resp.status_code,
                retryable=resp.status_code >= 500 or resp.status_code == 429,
            )

        data = resp.json()
        message = data.get("message") or {}
        content = str(message.get("content", ""))
        prompt_tokens = int(data.get("prompt_eval_count") or 0)
        completion_tokens = int(data.get("eval_count") or 0)
        usage = LlmUsage(
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            total_tokens=prompt_tokens + completion_tokens,
        )
        return LlmResponse(
            provider=self.name,
            model=str(data.get("model") or model),
            content=content,
            usage=usage,
            latency_ms=latency_ms,
            raw_finish_reason=data.get("done_reason"),
        )

    def list_models(self, *, timeout_seconds: float = 10.0) -> list[dict[str, Any]]:
        """Fetch local models from Ollama ``GET /api/tags``."""
        url = f"{self._base_url}/api/tags"
        try:
            if self._client is not None:
                resp = self._client.get(url, timeout=timeout_seconds)
            else:
                with httpx.Client() as client:
                    resp = client.get(url, timeout=timeout_seconds)
        except httpx.TimeoutException as exc:
            raise LlmProviderError(
                "Ollama catalog request timed out",
                provider=self.name,
                retryable=True,
                is_timeout=True,
            ) from exc
        except httpx.HTTPError as exc:
            raise LlmProviderError(
                f"Ollama catalog transport error: {type(exc).__name__}",
                provider=self.name,
                retryable=True,
            ) from exc

        if resp.status_code >= 400:
            raise LlmProviderError(
                f"Ollama catalog returned HTTP {resp.status_code}",
                provider=self.name,
                status_code=resp.status_code,
                retryable=resp.status_code >= 500 or resp.status_code == 429,
            )

        payload = resp.json()
        items = payload.get("models") or []
        models: list[dict[str, Any]] = []
        for item in items:
            if not isinstance(item, dict):
                continue
            name = str(item.get("name") or item.get("model") or "").strip()
            if not name:
                continue
            models.append(
                {
                    "id": name,
                    "provider": self.name,
                    "details": item.get("details") or {},
                    "size": item.get("size"),
                    "modified_at": item.get("modified_at"),
                }
            )
        return models
