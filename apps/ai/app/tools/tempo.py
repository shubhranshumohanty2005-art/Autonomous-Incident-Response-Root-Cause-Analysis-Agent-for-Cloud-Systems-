"""Read-only Tempo trace search & service-edge extraction tool."""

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


class TempoReadTool:
    """Strictly read-only Tempo trace query tool extracting slow spans & call edges."""

    def __init__(
        self,
        *,
        base_url: str | None = None,
        client: httpx.Client | None = None,
        fixture_traces: Mapping[str, Sequence[dict[str, Any]]] | None = None,
    ) -> None:
        self._base_url = (base_url or os.getenv("TEMPO_URL") or "").rstrip("/")
        self._client = client
        self._fixture_traces = {k: list(v) for k, v in (fixture_traces or {}).items()}

    def search_traces(
        self,
        ctx: ToolContext,
        *,
        service: str,
        limit: int = 20,
    ) -> ToolResult:
        safe_svc = validate_service_name(service)
        safe_limit = max(1, min(limit, MAX_TOOL_ITEMS))
        query_desc = f'{{resource.service.name="{safe_svc}"}}'
        traces: list[dict[str, Any]] = []

        if safe_svc in self._fixture_traces:
            traces = list(self._fixture_traces[safe_svc][:safe_limit])
        elif self._base_url:
            url = f"{self._base_url}/api/search"
            params: dict[str, Any] = {
                "q": query_desc,
                "start": int(ctx.start_time.timestamp()),
                "end": int(ctx.end_time.timestamp()),
                "limit": safe_limit,
            }
            try:
                if self._client is not None:
                    resp = self._client.get(url, params=params, timeout=10.0)
                else:
                    with httpx.Client() as client:
                        resp = client.get(url, params=params, timeout=10.0)
                resp.raise_for_status()
                payload = resp.json()
            except httpx.HTTPError as exc:
                raise ReadOnlyToolError(f"Tempo query failed: {type(exc).__name__}") from exc

            for item in (payload.get("traces") or [])[:safe_limit]:
                traces.append(
                    {
                        "traceId": str(item.get("traceID", "")),
                        "rootService": str(item.get("rootServiceName", safe_svc)),
                        "durationMs": float(item.get("durationMs") or 0.0),
                        "error": bool(item.get("error", False)),
                        "edges": list(item.get("edges") or []),
                    }
                )

        if traces:
            text_lines = [
                (
                    f"trace={t.get('traceId', 'unknown')} root={t.get('rootService', safe_svc)} "
                    f"durationMs={t.get('durationMs', 0)} error={t.get('error', False)}"
                )
                for t in traces
            ]
        else:
            text_lines = [f"[no matching traces for {safe_svc}]"]

        return build_safe_tool_result(
            tool="tempo.search_traces",
            query=query_desc,
            source=f"tempo/{safe_svc}",
            kind="trace_summary",
            text="\n".join(text_lines),
            summary=f"Retrieved {len(traces)} trace(s) for {safe_svc}",
            ctx=ctx,
            raw_items=traces,
        )
