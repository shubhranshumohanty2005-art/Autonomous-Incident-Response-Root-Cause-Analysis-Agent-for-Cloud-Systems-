"""NVIDIA NIM cloud LLM adapter (OpenAI-compatible heavy reasoning tier)."""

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
    parse_retry_after,
)

DEFAULT_NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1"


class NvidiaAdapter(LlmProviderAdapter):
    """Calls NVIDIA NIM's OpenAI-compatible ``/chat/completions`` endpoint safely."""

    def __init__(
        self,
        *,
        api_key: str | None = None,
        base_url: str | None = None,
        model: str | None = None,
        client: httpx.Client | None = None,
    ) -> None:
        self._api_key = api_key if api_key is not None else os.getenv("NVIDIA_API_KEY", "")
        self._base_url = (
            base_url or os.getenv("NVIDIA_BASE_URL") or DEFAULT_NVIDIA_BASE_URL
        ).rstrip("/")
        self._model = (model if model is not None else os.getenv("NVIDIA_MODEL", "")).strip()
        self._client = client

    @property
    def name(self) -> LlmProviderName:
        return "nvidia"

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
                f"NVIDIA model not configured for role '{request.role_name}'; "
                f"set {role_env} or NVIDIA_MODEL",
                provider=self.name,
                retryable=False,
            )
        return resolved

    def is_configured(self) -> bool:
        return bool(self._api_key and self._api_key.strip())

    def complete(self, request: LlmRequest) -> LlmResponse:
        if not self.is_configured():
            raise LlmProviderError(
                "NVIDIA_API_KEY is not configured",
                provider=self.name,
                retryable=False,
            )

        model = self._resolve_model(request)
        payload: dict[str, Any] = {
            "model": model,
            "messages": [{"role": m.role, "content": m.content} for m in request.messages],
            "temperature": request.temperature,
            "max_tokens": request.max_tokens,
        }
        if request.response_format_json:
            payload["response_format"] = {"type": "json_object"}

        headers = {
            "Authorization": f"Bearer {self._api_key.strip()}",
            "Content-Type": "application/json",
        }
        url = f"{self._base_url}/chat/completions"

        start = time.perf_counter()
        try:
            if self._client is not None:
                resp = self._client.post(
                    url,
                    json=payload,
                    headers=headers,
                    timeout=request.timeout_seconds,
                )
            else:
                with httpx.Client() as client:
                    resp = client.post(
                        url,
                        json=payload,
                        headers=headers,
                        timeout=request.timeout_seconds,
                    )
        except httpx.TimeoutException as exc:
            raise LlmProviderError(
                "NVIDIA request timed out",
                provider=self.name,
                retryable=True,
                is_timeout=True,
            ) from exc
        except httpx.HTTPError as exc:
            raise LlmProviderError(
                f"NVIDIA transport error: {type(exc).__name__}",
                provider=self.name,
                retryable=True,
            ) from exc

        latency_ms = max(0, int((time.perf_counter() - start) * 1000))
        if resp.status_code >= 400:
            retry_after = parse_retry_after(resp.headers.get("Retry-After"))
            raise LlmProviderError(
                f"NVIDIA returned HTTP {resp.status_code}",
                provider=self.name,
                status_code=resp.status_code,
                retry_after_seconds=retry_after,
                retryable=resp.status_code == 429 or resp.status_code >= 500,
            )

        data = resp.json()
        choices = data.get("choices") or []
        first = choices[0] if choices else {}
        message = first.get("message") or {}
        content = str(message.get("content", ""))
        usage_raw = data.get("usage") or {}
        prompt_tokens = int(usage_raw.get("prompt_tokens") or 0)
        completion_tokens = int(usage_raw.get("completion_tokens") or 0)
        total_tokens = int(usage_raw.get("total_tokens") or (prompt_tokens + completion_tokens))
        return LlmResponse(
            provider=self.name,
            model=str(data.get("model") or model),
            content=content,
            usage=LlmUsage(
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                total_tokens=total_tokens,
            ),
            latency_ms=latency_ms,
            raw_finish_reason=first.get("finish_reason"),
        )

    def list_models(self, *, timeout_seconds: float = 10.0) -> list[dict[str, Any]]:
        """Fetch available models from NVIDIA NIM ``GET /models`` without leaking API keys."""
        if not self.is_configured():
            raise LlmProviderError(
                "NVIDIA_API_KEY is not configured",
                provider=self.name,
                retryable=False,
            )
        headers = {"Authorization": f"Bearer {self._api_key.strip()}"}
        url = f"{self._base_url}/models"
        try:
            if self._client is not None:
                resp = self._client.get(url, headers=headers, timeout=timeout_seconds)
            else:
                with httpx.Client() as client:
                    resp = client.get(url, headers=headers, timeout=timeout_seconds)
        except httpx.TimeoutException as exc:
            raise LlmProviderError(
                "NVIDIA catalog request timed out",
                provider=self.name,
                retryable=True,
                is_timeout=True,
            ) from exc
        except httpx.HTTPError as exc:
            raise LlmProviderError(
                f"NVIDIA catalog transport error: {type(exc).__name__}",
                provider=self.name,
                retryable=True,
            ) from exc

        if resp.status_code >= 400:
            raise LlmProviderError(
                f"NVIDIA catalog returned HTTP {resp.status_code}",
                provider=self.name,
                status_code=resp.status_code,
                retry_after_seconds=parse_retry_after(resp.headers.get("Retry-After")),
                retryable=resp.status_code == 429 or resp.status_code >= 500,
            )

        payload = resp.json()
        items = payload.get("data") or []
        models: list[dict[str, Any]] = []
        for item in items:
            if not isinstance(item, dict) or not item.get("id"):
                continue
            entry = {k: v for k, v in item.items() if k not in {"api_key", "authorization"}}
            entry["id"] = str(item["id"])
            entry["provider"] = self.name
            models.append(entry)
        return models
