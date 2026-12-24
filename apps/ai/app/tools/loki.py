"""Read-only Loki log query tool with safe label selectors, redaction & capping."""

from __future__ import annotations

import os
from collections.abc import Mapping, Sequence
from typing import Any

import httpx

from .base import (
    MAX_TOOL_ITEMS,
    ReadOnlyToolError,
    ToolContext,
    ToolResult,
    build_safe_tool_result,
    validate_service_name,
)

ALLOWED_LEVELS: frozenset[str] = frozenset({"debug", "info", "warn", "warning", "error", "fatal"})


def build_safe_logql(
    service: str,
    *,
    level: str | None = None,
    contains: str | None = None,
) -> str:
    """Construct a safe read-only LogQL selector without allowing arbitrary query injection."""
    safe_svc = validate_service_name(service)
    parts = [f'service="{safe_svc}"']
    if level:
        norm_level = level.strip().lower()
        if norm_level not in ALLOWED_LEVELS:
            raise ReadOnlyToolError(f"Unsupported log level filter: {level!r}")
        parts.append(f'level="{norm_level}"')
    selector = "{" + ", ".join(parts) + "}"
    if contains:
        # Escape backslashes and double quotes strictly for LogQL literal matching.
        escaped = contains.replace("\\", "\\\\").replace('"', '\\"').replace("\n", " ")[:120]
        return f'{selector} |= "{escaped}"'
    return selector


class LokiReadTool:
    """Strictly read-only Loki log fetcher (supports HTTP or injected fixture lines)."""

    def __init__(
        self,
        *,
        base_url: str | None = None,
        client: httpx.Client | None = None,
        fixture_logs: Mapping[str, Sequence[str]] | None = None,
    ) -> None:
        self._explicit_base_url = base_url is not None
        self._base_url = (base_url or os.getenv("LOKI_URL") or "").rstrip("/")
        self._client = client
        self._fixture_logs = dict(fixture_logs) if fixture_logs is not None else None

    def query_logs(
        self,
        ctx: ToolContext,
        *,
        service: str,
        level: str | None = None,
        contains: str | None = None,
        limit: int = 30,
    ) -> ToolResult:
        safe_limit = max(1, min(limit, MAX_TOOL_ITEMS))
        logql = build_safe_logql(service, level=level, contains=contains)

        lines: list[str] = []
        use_fixture_only = self._fixture_logs is not None and not self._explicit_base_url
        if self._fixture_logs is not None and (use_fixture_only or service in self._fixture_logs):
            raw_lines = [str(line) for line in self._fixture_logs.get(service, ())]
            if level:
                raw_lines = [ln for ln in raw_lines if level.lower() in ln.lower()]
            if contains:
                raw_lines = [ln for ln in raw_lines if contains.lower() in ln.lower()]
            lines = raw_lines[:safe_limit]
        elif self._base_url:
            params: dict[str, Any] = {
                "query": logql,
                "start": str(int(ctx.start_time.timestamp() * 1e9)),
                "end": str(int(ctx.end_time.timestamp() * 1e9)),
                "limit": safe_limit,
                "direction": "backward",
            }
            url = f"{self._base_url}/loki/api/v1/query_range"
            try:
                if self._client is not None:
                    resp = self._client.get(url, params=params, timeout=10.0)
                else:
                    with httpx.Client() as client:
                        resp = client.get(url, params=params, timeout=10.0)
                resp.raise_for_status()
                payload = resp.json()
            except httpx.HTTPError as exc:
                raise ReadOnlyToolError(f"Loki query failed: {type(exc).__name__}") from exc

            for stream in (payload.get("data") or {}).get("result") or []:
                for _ts, msg in stream.get("values") or []:
                    lines.append(str(msg))
                    if len(lines) >= safe_limit:
                        break
                if len(lines) >= safe_limit:
                    break

        joined = "\n".join(lines) if lines else "[no matching log lines]"
        return build_safe_tool_result(
            tool="loki.query_logs",
            query=logql,
            source=f"loki/{service}",
            kind="log_excerpt",
            text=joined,
            summary=f"Retrieved {len(lines)} log line(s) for {service}",
            ctx=ctx,
            raw_items=[{"service": service, "line": ln} for ln in lines],
        )
