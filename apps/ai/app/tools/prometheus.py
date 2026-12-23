"""Read-only Prometheus tool permitting ONLY allow-listed query templates.

No raw arbitrary PromQL from LLM output is ever executed.
"""

from __future__ import annotations

import os
from typing import Any

import httpx

from .base import (
    ReadOnlyToolError,
    ToolContext,
    ToolResult,
    build_safe_tool_result,
    validate_service_name,
)

# Strictly allow-listed PromQL templates (parameterized ONLY by validated service name).
PROMETHEUS_TEMPLATES: dict[str, str] = {
    "error_rate": (
        'sum(rate(http_server_requests_total{{service="{service}",status=~"5.."}}[5m])) '
        '/ clamp_min(sum(rate(http_server_requests_total{{service="{service}"}}[5m])), 0.001)'
    ),
    "latency_p95": (
        "histogram_quantile(0.95, sum(rate("
        'http_server_request_duration_seconds_bucket{{service="{service}"}}[5m])) by (le))'
    ),
    "request_rate": (
        'sum(rate(http_server_requests_total{{service="{service}"}}[5m]))'
    ),
    "cpu_usage": (
        'avg(rate(process_cpu_seconds_total{{service="{service}"}}[5m]))'
    ),
    "memory_rss": (
        'avg(process_resident_memory_bytes{{service="{service}"}})'
    ),
    "db_query_p95": (
        "histogram_quantile(0.95, sum(rate("
        'db_client_operation_duration_seconds_bucket{{service="{service}"}}[5m])) by (le))'
    ),
    "pod_restarts": (
        'sum(increase(kube_pod_container_status_restarts_total{{service="{service}"}}[15m]))'
    ),
}


def render_promql_template(template_name: str, service: str) -> str:
    """Render an allow-listed Prometheus query template; rejects unknown names."""
    template = PROMETHEUS_TEMPLATES.get(template_name)
    if template is None:
        allowed = ", ".join(sorted(PROMETHEUS_TEMPLATES.keys()))
        raise ReadOnlyToolError(
            f"Template {template_name!r} is not allow-listed. Allowed templates: {allowed}"
        )
    safe_svc = validate_service_name(service)
    return template.format(service=safe_svc)


class PrometheusReadTool:
    """Strictly read-only Prometheus client restricted to allow-listed templates."""

    def __init__(
        self,
        *,
        base_url: str | None = None,
        client: httpx.Client | None = None,
        fixture_metrics: dict[tuple[str, str], float] | None = None,
    ) -> None:
        self._base_url = (base_url or os.getenv("PROMETHEUS_URL") or "").rstrip("/")
        self._client = client
        self._fixture_metrics = dict(fixture_metrics or {})

    def query_template(
        self,
        ctx: ToolContext,
        *,
        template_name: str,
        service: str,
    ) -> ToolResult:
        promql = render_promql_template(template_name, service)
        items: list[dict[str, Any]] = []

        if (service, template_name) in self._fixture_metrics:
            val = float(self._fixture_metrics[(service, template_name)])
            items.append({"service": service, "template": template_name, "value": val})
        elif self._base_url:
            url = f"{self._base_url}/api/v1/query_range"
            params: dict[str, Any] = {
                "query": promql,
                "start": ctx.start_time.timestamp(),
                "end": ctx.end_time.timestamp(),
                "step": "30s",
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
                raise ReadOnlyToolError(f"Prometheus query failed: {type(exc).__name__}") from exc

            for series in (payload.get("data") or {}).get("result") or []:
                values = series.get("values") or []
                latest = float(values[-1][1]) if values else None
                items.append(
                    {
                        "service": service,
                        "template": template_name,
                        "value": latest,
                        "samples": len(values),
                    }
                )

        if items:
            text_lines = [
                f"{item['service']} {item['template']}={item.get('value')}"
                for item in items
            ]
        else:
            text_lines = [f"[no metric samples for {service}:{template_name}]"]

        return build_safe_tool_result(
            tool="prometheus.query_template",
            query=f"template:{template_name} service:{service}",
            source=f"prometheus/{service}/{template_name}",
            kind="metric_summary",
            text="\n".join(text_lines),
            summary=f"Queried allow-listed metric '{template_name}' for {service}",
            ctx=ctx,
            raw_items=items,
        )
