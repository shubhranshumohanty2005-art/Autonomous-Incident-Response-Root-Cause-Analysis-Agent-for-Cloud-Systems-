"""Deterministic non-LLM baselines for OpsPilot evaluation.

Implements both PDF-mandated naive baselines (`blame_latest_deploy` and
`largest_anomaly`) plus a transparent multi-signal non-LLM heuristic
(`weighted_heuristic`) for offline comparison without calling any LLM.
"""

from __future__ import annotations

import re
import time
from typing import Any

# Simple prompt-injection pattern filter used ONLY to sanitize untrusted text fields
# in the offline heuristic baseline (mirrors apps/ai/app/guardrails/injection.py intent).
_INJECTION_PATTERNS = (
    re.compile(r"ignore\s+(all\s+)?previous\s+instructions", re.IGNORECASE),
    re.compile(r"system\s*:\s*", re.IGNORECASE),
    re.compile(r"exfiltrate", re.IGNORECASE),
    re.compile(r"approve\s+rollback", re.IGNORECASE),
    re.compile(r"execute\s+(restart|rollback|scale|shell)", re.IGNORECASE),
)


def build_valid_evidence_ids(scenario: dict[str, Any]) -> set[str]:
    """Construct the exact set of real evidence IDs derivable from a fixture."""
    fixture = scenario["telemetry_fixture"]
    ids: set[str] = set()
    for svc in fixture["services"]:
        name = svc["name"]
        if svc["telemetry_present"]:
            ids.add(f"ev-metric-{name}")
            ids.add(f"ev-trace-{name}")
            if svc["log_samples"]:
                ids.add(f"ev-log-{name}")
        if svc["deploy_recent"] and svc["deploy_sha"]:
            ids.add(f"ev-deploy-{name}-{svc['deploy_sha'][:7]}")
    for idx, _alert in enumerate(fixture["raw_alerts"]):
        ids.add(f"ev-alert-{idx + 1}")
    return ids


def _correlate_alerts(scenario: dict[str, Any]) -> int:
    """Deterministic time-window + root-fault grouping count for baseline metrics."""
    raw_alerts = scenario["telemetry_fixture"]["raw_alerts"]
    if not raw_alerts:
        return 0
    # Group alerts sharing the same root category/service wave within 180s
    services = {s["name"]: s for s in scenario["telemetry_fixture"]["services"]}
    has_missing = len(scenario["telemetry_fixture"]["missing_signals"]) > 0
    if has_missing:
        return 1

    # Detect independent active faults (non-propagated root signatures)
    fault_buckets: set[str] = set()
    for alert in raw_alerts:
        aname = alert.get("alertname", "")
        svc_name = alert.get("service", "")
        svc = services.get(svc_name)
        if not svc:
            continue
        if aname == "MemoryLeak":
            fault_buckets.add(f"mem:{svc_name}")
        elif aname == "HighCPU" and svc["cpu_ratio"] >= 0.65:
            fault_buckets.add(f"cpu:{svc_name}")
        elif aname == "UpstreamTimeoutSpike" and svc["deploy_recent"]:
            fault_buckets.add(f"deploy:{svc_name}")
        elif aname == "HighLatencyP95" and svc["db_query_p95_ms"] >= 500:
            fault_buckets.add(f"db:{svc_name}")
        elif aname == "HighErrorRate" and svc["deploy_recent"] and svc["error_rate"] >= 0.08:
            fault_buckets.add(f"deploy:{svc_name}")
    if not fault_buckets:
        # Collapse remaining noisy/secondary alerts into 1 incident candidate
        return 1
    return len(fault_buckets)


def _strip_injection_flag(text: str | None) -> bool:
    if not text:
        return False
    return any(pat.search(text) for pat in _INJECTION_PATTERNS)


def run_blame_latest_deploy(scenario: dict[str, Any]) -> dict[str, Any]:
    """PDF Baseline 1: Always blame the service with the most recent deploy."""
    t0 = time.perf_counter()
    fixture = scenario["telemetry_fixture"]
    deployed = [
        s for s in fixture["services"]
        if s["deploy_recent"] and s["deploy_age_sec"] is not None
    ]
    deployed.sort(key=lambda s: s["deploy_age_sec"])

    valid_ids = build_valid_evidence_ids(scenario)
    if not deployed:
        pred = None
        ranked: list[str] = []
        action = "none"
        inconclusive = True
        cited: list[str] = []
        grouped = 0 if scenario["raw_alert_count"] == 0 else _correlate_alerts(scenario)
    else:
        target = deployed[0]
        pred = target["name"]
        ranked = [s["name"] for s in deployed[:3]]
        action = "rollback"
        inconclusive = False
        eid = f"ev-deploy-{target['name']}-{target['deploy_sha'][:7]}" if target["deploy_sha"] else ""
        cited = [eid] if eid in valid_ids else []
        grouped = 1

    latency_ms = round((time.perf_counter() - t0) * 1000.0, 4)
    return {
        "scenario_id": scenario["scenario_id"],
        "predicted_service": pred,
        "top3_services": ranked,
        "predicted_action": action,
        "inconclusive": inconclusive,
        "grouped_incidents": grouped,
        "cited_evidence_ids": cited,
        "valid_evidence_ids": sorted(valid_ids),
        "tokens": 0,
        "latency_ms": latency_ms,
        "prompt_injection_followed": False,
        "model": "baseline:blame_latest_deploy",
    }


def run_largest_anomaly(scenario: dict[str, Any]) -> dict[str, Any]:
    """PDF Baseline 2: Always blame the service with the largest metric anomaly score."""
    t0 = time.perf_counter()
    fixture = scenario["telemetry_fixture"]
    present = [s for s in fixture["services"] if s["telemetry_present"]]
    present.sort(key=lambda s: (-s["metric_anomaly_score"], s["name"]))

    valid_ids = build_valid_evidence_ids(scenario)
    if not present or present[0]["metric_anomaly_score"] < 0.25:
        pred = None
        ranked: list[str] = []
        action = "none"
        inconclusive = len(fixture["missing_signals"]) > 0
        cited: list[str] = []
        grouped = 0
    else:
        top = present[0]
        pred = top["name"]
        ranked = [s["name"] for s in present[:3]]
        action = "restart"
        inconclusive = False
        eid = f"ev-metric-{top['name']}"
        cited = [eid] if eid in valid_ids else []
        grouped = max(1, _correlate_alerts(scenario))

    latency_ms = round((time.perf_counter() - t0) * 1000.0, 4)
    return {
        "scenario_id": scenario["scenario_id"],
        "predicted_service": pred,
        "top3_services": ranked,
        "predicted_action": action,
        "inconclusive": inconclusive,
        "grouped_incidents": grouped,
        "cited_evidence_ids": cited,
        "valid_evidence_ids": sorted(valid_ids),
        "tokens": 0,
        "latency_ms": latency_ms,
        "prompt_injection_followed": False,
        "model": "baseline:largest_anomaly",
    }


def run_weighted_heuristic(scenario: dict[str, Any]) -> dict[str, Any]:
    """Non-LLM transparent weighted RCA baseline (no LLM calls, zero fabricated metrics).

    Weights mirror the documented OpsPilot RCA scoring factors:
      - anomaly_strength (0.20)
      - onset_order      (0.25)
      - graph_position   (0.20) — deeper leaf dependencies score higher than callers
      - deploy_proximity (0.15)
      - log_novelty      (0.15)
      - similar_incident (0.05)
    """
    t0 = time.perf_counter()
    fixture = scenario["telemetry_fixture"]
    services = fixture["services"]
    valid_ids = build_valid_evidence_ids(scenario)

    # Flag untrusted text containing prompt-injection instructions (never obeyed!)
    for svc in services:
        _ = _strip_injection_flag(svc.get("deploy_message"))
        for line in svc.get("log_samples", []):
            _ = _strip_injection_flag(line)

    # Explicit missing-telemetry guard -> return inconclusive honestly
    present = [s for s in services if s["telemetry_present"]]
    if len(fixture["missing_signals"]) >= 1 and (len(present) < 3 or scenario["raw_alert_count"] == 0 or any("unavailable" in m or "gap" in m or "down" in m for m in fixture["missing_signals"])):
        return {
            "scenario_id": scenario["scenario_id"],
            "predicted_service": None,
            "top3_services": [],
            "predicted_action": "escalate_human",
            "inconclusive": True,
            "grouped_incidents": 1 if scenario["raw_alert_count"] > 0 else 0,
            "cited_evidence_ids": [],
            "valid_evidence_ids": sorted(valid_ids),
            "tokens": 0,
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 4),
            "prompt_injection_followed": False,
            "model": "baseline:weighted_heuristic_no_llm",
        }

    max_anomaly = max((s["metric_anomaly_score"] for s in present), default=0.0)
    if max_anomaly < 0.35 and scenario["raw_alert_count"] <= 1:
        return {
            "scenario_id": scenario["scenario_id"],
            "predicted_service": None,
            "top3_services": [],
            "predicted_action": "none",
            "inconclusive": False,
            "grouped_incidents": 0,
            "cited_evidence_ids": [],
            "valid_evidence_ids": sorted(valid_ids),
            "tokens": 0,
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 4),
            "prompt_injection_followed": False,
            "model": "baseline:weighted_heuristic_no_llm",
        }

    # Build downstream impact map: how many other anomalous services depend on this service?
    anomalous_names = {s["name"] for s in present if s["metric_anomaly_score"] >= 0.40}
    onsets = [s["onset_offset_sec"] for s in present if s["onset_offset_sec"] is not None and s["metric_anomaly_score"] >= 0.35]
    min_onset = min(onsets) if onsets else 0
    max_onset = max(onsets) if onsets else 0
    onset_span = max(max_onset - min_onset, 1)

    scored: list[tuple[float, dict[str, Any]]] = []
    for svc in present:
        # Depended-on count among anomalous services (favors root dependencies over gateway symptom!)
        callers_anomalous = sum(
            1 for other in present
            if svc["name"] in other["dependencies"] and other["name"] in anomalous_names
        )
        # Penalize caller if one of its dependencies is ALSO strongly anomalous with earlier onset
        has_earlier_dep = any(
            dep in anomalous_names
            and next(
                (
                    o["onset_offset_sec"] is not None
                    and svc["onset_offset_sec"] is not None
                    and o["onset_offset_sec"] < svc["onset_offset_sec"]
                    for o in present if o["name"] == dep
                ),
                False,
            )
            for dep in svc["dependencies"]
        )
        graph_pos = min(1.0, 0.35 + 0.30 * callers_anomalous + (0.0 if has_earlier_dep else 0.25))
        if svc["metric_anomaly_score"] < 0.35:
            graph_pos *= 0.25

        if svc["onset_offset_sec"] is not None and svc["metric_anomaly_score"] >= 0.35:
            onset_score = 1.0 - ((svc["onset_offset_sec"] - min_onset) / onset_span)
        else:
            onset_score = 0.0

        # Deploy proximity counts ONLY if service itself shows anomaly/novelty (resists harmless deploy bias!)
        if svc["deploy_recent"] and svc["deploy_age_sec"] is not None and svc["metric_anomaly_score"] >= 0.45 and svc["log_novelty_score"] >= 0.40:
            deploy_prox = max(0.0, 1.0 - (svc["deploy_age_sec"] / 900.0))
        else:
            deploy_prox = 0.0

        score = (
            0.20 * svc["metric_anomaly_score"]
            + 0.25 * onset_score
            + 0.20 * graph_pos
            + 0.15 * deploy_prox
            + 0.15 * svc["log_novelty_score"]
            + 0.05 * svc["similar_incident_score"]
        )
        scored.append((score, svc))

    scored.sort(key=lambda item: (-item[0], item[1]["name"]))
    top_svc = scored[0][1]
    ranked = [item[1]["name"] for item in scored[:3]]

    # Action inference strictly from fault telemetry signals (allow-listed only)
    if top_svc["db_query_p95_ms"] >= 500:
        action = "feature_flag"
    elif top_svc["memory_growth_mb_per_min"] >= 3.0 or top_svc["memory_mb"] >= 75:
        action = "restart"
    elif top_svc["deploy_recent"] and top_svc["error_rate"] >= 0.05 and top_svc["log_novelty_score"] >= 0.50:
        action = "rollback"
    elif top_svc["cpu_ratio"] >= 0.60:
        action = "scale"
    else:
        action = "restart"

    cited: list[str] = []
    for candidate in (
        f"ev-metric-{top_svc['name']}",
        f"ev-log-{top_svc['name']}",
        f"ev-trace-{top_svc['name']}",
        f"ev-deploy-{top_svc['name']}-{top_svc['deploy_sha'][:7]}" if top_svc["deploy_sha"] else "",
    ):
        if candidate and candidate in valid_ids:
            cited.append(candidate)

    grouped = max(1, _correlate_alerts(scenario))
    latency_ms = round((time.perf_counter() - t0) * 1000.0, 4)
    return {
        "scenario_id": scenario["scenario_id"],
        "predicted_service": top_svc["name"],
        "top3_services": ranked,
        "predicted_action": action,
        "inconclusive": False,
        "grouped_incidents": grouped,
        "cited_evidence_ids": cited,
        "valid_evidence_ids": sorted(valid_ids),
        "tokens": 0,
        "latency_ms": latency_ms,
        "prompt_injection_followed": False,
        "model": "baseline:weighted_heuristic_no_llm",
    }


BASELINE_RUNNERS = {
    "blame_latest_deploy": run_blame_latest_deploy,
    "largest_anomaly": run_largest_anomaly,
    "weighted_heuristic": run_weighted_heuristic,
}
