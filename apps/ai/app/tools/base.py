"""Base types and safety helpers for strictly read-only investigation tools.

Security invariant: Investigation tools NEVER expose runtime control actions
(restart, rollback, scale, feature_flag, shell, or HTTP writes).
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from app.guardrails.injection import sanitize_untrusted_text
from app.guardrails.redactor import redact_text

MAX_TOOL_OUTPUT_CHARS = 8_000
MAX_TOOL_ITEMS = 50
SERVICE_NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,62}$")
COMMIT_SHA_RE = re.compile(r"^[0-9a-f]{7,40}$", re.IGNORECASE)


class ReadOnlyToolError(RuntimeError):
    """Raised when a read-only tool input fails validation or the backend errors."""


def validate_service_name(service: str) -> str:
    cleaned = service.strip()
    if not SERVICE_NAME_RE.fullmatch(cleaned):
        raise ReadOnlyToolError(f"Invalid service name: {service!r}")
    return cleaned


def validate_commit_sha(sha: str) -> str:
    cleaned = sha.strip()
    if not COMMIT_SHA_RE.fullmatch(cleaned):
        raise ReadOnlyToolError(f"Invalid commit SHA: {sha!r}")
    return cleaned.lower()


def cap_text(text: str, max_chars: int = MAX_TOOL_OUTPUT_CHARS) -> str:
    if len(text) <= max_chars:
        return text
    return text[:max_chars].rstrip() + "\n[truncated]"


@dataclass(frozen=True)
class ToolContext:
    """Server-controlled execution context passed to every read-only tool.

    ``org_id`` is ALWAYS injected server-side — never accepted from LLM output.
    """

    org_id: str
    incident_id: str
    start_time: datetime
    end_time: datetime
    custom_redaction_patterns: tuple[str, ...] = ()

    def __post_init__(self) -> None:
        if not self.org_id.strip():
            raise ValueError("ToolContext.org_id is mandatory and cannot be blank")


@dataclass(frozen=True)
class ToolResult:
    """Capped, redacted, untrusted-data-framed output from a read-only tool."""

    tool: str
    query: str
    summary: str
    framed_excerpt: str
    raw_items: list[dict[str, Any]] = field(default_factory=list)
    suspicious: bool = False
    injection_signals: tuple[str, ...] = ()
    truncated: bool = False


def build_safe_tool_result(
    *,
    tool: str,
    query: str,
    source: str,
    kind: str,
    text: str,
    summary: str,
    ctx: ToolContext,
    raw_items: Sequence[dict[str, Any]] = (),
    max_chars: int = MAX_TOOL_OUTPUT_CHARS,
    max_items: int = MAX_TOOL_ITEMS,
) -> ToolResult:
    """Redact, cap, and frame untrusted tool output before returning to any agent."""
    truncated = len(text) > max_chars or len(raw_items) > max_items
    redacted_query = redact_text(query, ctx.custom_redaction_patterns).text
    capped_text = cap_text(text, max_chars)
    sanitized = sanitize_untrusted_text(
        capped_text,
        source=source,
        kind=kind,
        max_chars=max_chars,
        custom_redaction_patterns=ctx.custom_redaction_patterns,
        apply_redaction=True,
    )
    redacted_summary = redact_text(summary, ctx.custom_redaction_patterns).text
    return ToolResult(
        tool=tool,
        query=redacted_query,
        summary=redacted_summary,
        framed_excerpt=sanitized.framed,
        raw_items=list(raw_items[:max_items]),
        suspicious=sanitized.suspicious,
        injection_signals=sanitized.injection_signals,
        truncated=truncated,
    )
