"""Deterministic recorded-response adapter for CI and offline demos."""

from __future__ import annotations

import json
import time
from collections.abc import Callable
from typing import Any

from .base import (
    LlmProviderAdapter,
    LlmProviderName,
    LlmRequest,
    LlmResponse,
    LlmUsage,
)

DEFAULT_RECORDED_MODEL = "opspilot-recorded-v1"

RecordedResponder = Callable[[LlmRequest], str]


def _default_response_for_role(request: LlmRequest) -> str:
    role = request.role_name
    if role == "planner":
        return json.dumps(
            {
                "focus_services": request.metadata.get("services", []),
                "steps": ["logs", "metrics", "traces", "code_change", "knowledge"],
                "rationale": "Parallel telemetry triage followed by runbook lookup and ranking.",
            }
        )
    if role in {"logs", "metrics", "traces", "code_change"}:
        return json.dumps(
            {
                "agent": role,
                "summary": f"Recorded {role} analysis completed using provided evidence.",
                "cited_evidence_ids": request.metadata.get("evidence_ids", [])[:5],
            }
        )
    if role == "synthesizer":
        return json.dumps(
            {
                "explanation": (
                    "Deterministic weighted RCA ranking reflects observed anomaly strength, "
                    "onset ordering, graph position, deploy proximity, log novelty, and prior "
                    "incident similarity."
                ),
            }
        )
    if role == "critic":
        return json.dumps(
            {
                "verdict": "supported",
                "note": "Claims checked against existing evidence IDs and counter-evidence.",
            }
        )
    if role == "postmortem":
        return json.dumps(
            {
                "summary": "Draft blameless postmortem compiled strictly from recorded facts.",
                "lessons_learned": [
                    "Keep automated rollback playbooks aligned with deploy health gates."
                ],
            }
        )
    if role == "chat":
        tz = str(request.metadata.get("timezone", "UTC"))
        return (
            f"Read-only summary (timezone={tz}): I inspected the available evidence and "
            "knowledge citations without executing any actions."
        )
    return json.dumps({"summary": f"Recorded deterministic response for role '{role}'."})


class RecordedAdapter(LlmProviderAdapter):
    """Zero-network deterministic LLM adapter for tests, CI, and offline demos."""

    def __init__(
        self,
        *,
        responses_by_hash: dict[str, str] | None = None,
        responses_by_role: dict[str, str] | None = None,
        responder: RecordedResponder | None = None,
        model: str = DEFAULT_RECORDED_MODEL,
        catalog_models: list[dict[str, Any]] | None = None,
    ) -> None:
        self._by_hash = dict(responses_by_hash or {})
        self._by_role = dict(responses_by_role or {})
        self._responder = responder
        self._model = model
        self._catalog_models = list(catalog_models) if catalog_models is not None else None
        self.calls: list[LlmRequest] = []

    def list_models(self, *, timeout_seconds: float = 10.0) -> list[dict[str, Any]]:
        _ = timeout_seconds
        if self._catalog_models is not None:
            return list(self._catalog_models)
        return [{"id": self._model, "provider": self.name, "active": True}]

    @property
    def name(self) -> LlmProviderName:
        return "recorded"

    @property
    def default_model(self) -> str:
        return self._model

    def is_configured(self) -> bool:
        return True

    def complete(self, request: LlmRequest) -> LlmResponse:
        start = time.perf_counter()
        self.calls.append(request)

        phash = request.prompt_hash()
        if self._responder is not None:
            content = self._responder(request)
        elif phash in self._by_hash:
            content = self._by_hash[phash]
        elif request.role_name in self._by_role:
            content = self._by_role[request.role_name]
        else:
            content = _default_response_for_role(request)

        prompt_tokens = max(1, sum(len(m.content) for m in request.messages) // 4)
        completion_tokens = max(1, len(content) // 4)
        latency_ms = max(0, int((time.perf_counter() - start) * 1000))
        return LlmResponse(
            provider=self.name,
            model=self._model,
            content=content,
            usage=LlmUsage(
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                total_tokens=prompt_tokens + completion_tokens,
            ),
            latency_ms=latency_ms,
            raw_finish_reason="stop",
        )
