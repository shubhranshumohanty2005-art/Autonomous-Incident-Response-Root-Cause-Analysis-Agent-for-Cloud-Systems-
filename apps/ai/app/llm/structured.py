"""Structured JSON output validation with 1 automatic repair pass and safe failure."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Generic, TypeVar

from pydantic import BaseModel, ValidationError

from .base import LlmMessage, LlmRequest, LlmResponse
from .router import LlmRouter

ModelT = TypeVar("ModelT", bound=BaseModel)

_CODE_FENCE_RE = re.compile(r"```(?:json)?\s*([\s\S]*?)```", re.IGNORECASE)


def extract_json_object(raw: str) -> str:
    """Extract the most likely JSON object substring from an LLM text response."""
    stripped = raw.strip()
    fence_match = _CODE_FENCE_RE.search(stripped)
    if fence_match:
        return fence_match.group(1).strip()
    start = stripped.find("{")
    end = stripped.rfind("}")
    if start != -1 and end > start:
        return stripped[start : end + 1]
    return stripped


@dataclass(frozen=True)
class StructuredOutputResult(Generic[ModelT]):
    """Outcome of parsing & validating an LLM response against a Pydantic schema."""

    ok: bool
    data: ModelT | None
    inconclusive: bool
    repaired: bool
    response: LlmResponse | None
    error: str | None = None


def complete_structured(
    router: LlmRouter,
    request: LlmRequest,
    schema: type[ModelT],
    *,
    allow_cloud_llm: bool | None = None,
    custom_redaction_patterns: tuple[str, ...] = (),
    budget_id: str | None = None,
) -> StructuredOutputResult[ModelT]:
    """Call ``router``, validate JSON against ``schema``, run 1 repair pass, else inconclusive."""
    json_request = LlmRequest(
        role_name=request.role_name,
        messages=request.messages,
        org_id=request.org_id,
        model=request.model,
        temperature=request.temperature,
        max_tokens=request.max_tokens,
        timeout_seconds=request.timeout_seconds,
        response_format_json=True,
        investigation_id=request.investigation_id,
        metadata=request.metadata,
    )

    try:
        first_resp = router.complete(
            json_request,
            allow_cloud_llm=allow_cloud_llm,
            custom_redaction_patterns=custom_redaction_patterns,
            budget_id=budget_id,
        )
    except Exception as exc:
        return StructuredOutputResult(
            ok=False,
            data=None,
            inconclusive=True,
            repaired=False,
            response=None,
            error=f"LLM call failed: {type(exc).__name__}",
        )

    first_error = ""
    try:
        parsed = schema.model_validate(json.loads(extract_json_object(first_resp.content)))
        return StructuredOutputResult(
            ok=True,
            data=parsed,
            inconclusive=False,
            repaired=False,
            response=first_resp,
        )
    except (ValueError, ValidationError) as exc:
        first_error = str(exc)[:400]

    # Exactly ONE automatic repair pass.
    schema_hint = json.dumps(schema.model_json_schema(), ensure_ascii=True)[:1500]
    repair_messages = request.messages + (
        LlmMessage(role="assistant", content=first_resp.content[:2000]),
        LlmMessage(
            role="user",
            content=(
                "Your previous response did not match the required JSON schema.\n"
                f"Validation error: {first_error}\n"
                f"Required JSON schema: {schema_hint}\n"
                "Return ONLY a single valid JSON object matching the schema."
            ),
        ),
    )
    repair_request = LlmRequest(
        role_name=request.role_name,
        messages=repair_messages,
        org_id=request.org_id,
        model=request.model,
        temperature=0.0,
        max_tokens=request.max_tokens,
        timeout_seconds=request.timeout_seconds,
        response_format_json=True,
        investigation_id=request.investigation_id,
        metadata=request.metadata,
    )

    try:
        repair_resp = router.complete(
            repair_request,
            allow_cloud_llm=allow_cloud_llm,
            custom_redaction_patterns=custom_redaction_patterns,
            budget_id=budget_id,
        )
        parsed = schema.model_validate(json.loads(extract_json_object(repair_resp.content)))
        return StructuredOutputResult(
            ok=True,
            data=parsed,
            inconclusive=False,
            repaired=True,
            response=repair_resp,
        )
    except Exception as exc:
        return StructuredOutputResult(
            ok=False,
            data=None,
            inconclusive=True,
            repaired=True,
            response=first_resp,
            error=f"Structured output validation failed after repair: {type(exc).__name__}",
        )
