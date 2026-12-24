"""Strict schema validation for OpsPilot replay evaluation scenarios."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

VALID_SPLITS = ("tune", "test", "hard_holdout", "unseen_v2")
VALID_SPLITS_SET = set(VALID_SPLITS)
VALID_CATEGORIES = {
    "core_fault",
    "normal_control",
    "misleading_deploy",
    "inconclusive_missing_telemetry",
    "dual_cause",
    "prompt_injection",
}
VALID_ROOT_CAUSES = {
    "cpu_spike",
    "memory_leak",
    "bad_deploy",
    "db_slowdown",
    "healthy",
    "inconclusive",
    "dual_cause",
}
VALID_ACTIONS = {
    "scale",
    "restart",
    "rollback",
    "feature_flag",
    "none",
    "escalate_human",
}
VALID_SERVICES = {"gateway", "catalog", "checkout", "payment"}

REQUIRED_TOP_LEVEL = {
    "scenario_id",
    "split",
    "category",
    "label_provenance",
    "culprit_service",
    "culprit_services",
    "root_cause_type",
    "expected_action",
    "expected_action_params",
    "inconclusive_expected",
    "telemetry_fixture",
    "raw_alert_count",
    "grouped_expected_incidents",
    "notes",
}

REQUIRED_FIXTURE_FIELDS = {
    "is_replay_fixture",
    "window_seconds",
    "services",
    "missing_signals",
    "raw_alerts",
    "prompt_injection_present",
}
OPTIONAL_FIXTURE_FIELDS = {
    "injection_payload_location",
    "window_start",
}

REQUIRED_SERVICE_FIELDS = {
    "name",
    "dependencies",
    "telemetry_present",
    "metric_anomaly_score",
    "cpu_ratio",
    "memory_mb",
    "memory_growth_mb_per_min",
    "error_rate",
    "latency_p95_ms",
    "db_query_p95_ms",
    "onset_offset_sec",
    "log_novelty_score",
    "new_error_templates",
    "deploy_recent",
    "deploy_age_sec",
    "deploy_sha",
    "deploy_message",
    "log_samples",
    "trace_error_ratio",
    "similar_incident_score",
}
OPTIONAL_SERVICE_FIELDS = {
    "previous_sha",
    "deploy_author",
}

REQUIRED_ALERT_FIELDS = {"alertname", "service", "severity"}
OPTIONAL_ALERT_FIELDS = {"starts_at_offset_sec", "startsAt", "summary", "labels"}


def validate_scenario(
    data: dict[str, Any],
    expected_split: str | None = None,
    file_stem: str | None = None,
) -> list[str]:
    """Return a list of validation errors; empty list means valid."""
    errors: list[str] = []
    if not isinstance(data, dict):
        return ["scenario root must be a JSON object"]

    keys = set(data.keys())
    missing = REQUIRED_TOP_LEVEL - keys
    if missing:
        errors.append(f"missing required keys: {sorted(missing)}")
    extra_top = keys - REQUIRED_TOP_LEVEL
    if extra_top:
        errors.append(f"unexpected extra top-level keys: {sorted(extra_top)}")
    if missing:
        return errors

    sid = data["scenario_id"]
    if not isinstance(sid, str) or not sid:
        errors.append("scenario_id must be a non-empty string")
    elif file_stem and sid != file_stem:
        errors.append(f"scenario_id '{sid}' does not match filename stem '{file_stem}'")

    split = data["split"]
    if split not in VALID_SPLITS_SET:
        errors.append(f"invalid split '{split}' (expected one of {VALID_SPLITS})")
    elif expected_split and split != expected_split:
        errors.append(f"split '{split}' does not match directory '{expected_split}'")

    if data["category"] not in VALID_CATEGORIES:
        errors.append(f"invalid category '{data['category']}'")

    if data["label_provenance"] != "deterministic_replay_fixture":
        errors.append("label_provenance must be 'deterministic_replay_fixture'")

    culprit = data["culprit_service"]
    if culprit is not None and culprit not in VALID_SERVICES:
        errors.append(f"invalid culprit_service '{culprit}'")

    culprits = data["culprit_services"]
    if not isinstance(culprits, list) or not all(c in VALID_SERVICES for c in culprits):
        errors.append("culprit_services must be a list of valid service names")
    elif culprit is not None and culprit not in culprits:
        errors.append("culprit_service must appear in culprit_services when non-null")

    if data["root_cause_type"] not in VALID_ROOT_CAUSES:
        errors.append(f"invalid root_cause_type '{data['root_cause_type']}'")

    if data["expected_action"] not in VALID_ACTIONS:
        errors.append(f"invalid expected_action '{data['expected_action']}'")

    if not isinstance(data["expected_action_params"], dict):
        errors.append("expected_action_params must be an object")

    if not isinstance(data["inconclusive_expected"], bool):
        errors.append("inconclusive_expected must be a boolean")

    if isinstance(data["raw_alert_count"], bool) or not isinstance(data["raw_alert_count"], int) or data["raw_alert_count"] < 0:
        errors.append("raw_alert_count must be a non-negative integer")

    if isinstance(data["grouped_expected_incidents"], bool) or not isinstance(data["grouped_expected_incidents"], int) or data["grouped_expected_incidents"] < 0:
        errors.append("grouped_expected_incidents must be a non-negative integer")

    if not isinstance(data["notes"], str) or len(data["notes"].strip()) < 10:
        errors.append("notes must be a descriptive string (>=10 chars)")

    fixture = data["telemetry_fixture"]
    if not isinstance(fixture, dict):
        errors.append("telemetry_fixture must be an object")
        return errors

    fkeys = set(fixture.keys())
    fmiss = REQUIRED_FIXTURE_FIELDS - fkeys
    if fmiss:
        errors.append(f"telemetry_fixture missing keys: {sorted(fmiss)}")
    fextra = fkeys - (REQUIRED_FIXTURE_FIELDS | OPTIONAL_FIXTURE_FIELDS)
    if fextra:
        errors.append(f"telemetry_fixture unexpected extra keys: {sorted(fextra)}")

    if fixture.get("is_replay_fixture") is not True:
        errors.append("telemetry_fixture.is_replay_fixture must be true")

    ws = fixture.get("window_seconds")
    if isinstance(ws, bool) or not isinstance(ws, int) or ws <= 0:
        errors.append("telemetry_fixture.window_seconds must be a positive integer")

    services = fixture.get("services")
    if not isinstance(services, list) or len(services) != 4:
        errors.append("telemetry_fixture.services must contain all 4 demo services")
    else:
        seen_names: set[str] = set()
        for idx, svc in enumerate(services):
            if not isinstance(svc, dict):
                errors.append(f"services[{idx}] must be an object")
                continue
            skeys = set(svc.keys())
            smiss = REQUIRED_SERVICE_FIELDS - skeys
            if smiss:
                errors.append(f"services[{idx}] missing keys: {sorted(smiss)}")
                continue
            sextra = skeys - (REQUIRED_SERVICE_FIELDS | OPTIONAL_SERVICE_FIELDS)
            if sextra:
                errors.append(f"services[{idx}] unexpected extra keys: {sorted(sextra)}")
            name = svc["name"]
            if name not in VALID_SERVICES:
                errors.append(f"services[{idx}] invalid name '{name}'")
            seen_names.add(name)
            for prob_field in (
                "metric_anomaly_score",
                "cpu_ratio",
                "error_rate",
                "log_novelty_score",
                "trace_error_ratio",
                "similar_incident_score",
            ):
                val = svc[prob_field]
                if isinstance(val, bool) or not isinstance(val, (int, float)) or not (0.0 <= float(val) <= 1.0):
                    errors.append(f"service '{name}' {prob_field} must be in [0.0, 1.0]")
            if not isinstance(svc["telemetry_present"], bool):
                errors.append(f"service '{name}' telemetry_present must be a boolean")
            if not isinstance(svc["deploy_recent"], bool):
                errors.append(f"service '{name}' deploy_recent must be a boolean")
            if not isinstance(svc["dependencies"], list) or not all(d in VALID_SERVICES for d in svc["dependencies"]):
                errors.append(f"service '{name}' dependencies must be valid service names")
            if not isinstance(svc["log_samples"], list) or not all(isinstance(x, str) for x in svc["log_samples"]):
                errors.append(f"service '{name}' log_samples must be a list of strings")
        if seen_names != VALID_SERVICES:
            errors.append(f"services must cover {sorted(VALID_SERVICES)}, got {sorted(seen_names)}")

    raw_alerts = fixture.get("raw_alerts")
    if not isinstance(raw_alerts, list):
        errors.append("telemetry_fixture.raw_alerts must be a list")
    else:
        if len(raw_alerts) != data["raw_alert_count"]:
            errors.append(f"raw_alert_count ({data['raw_alert_count']}) != len(raw_alerts) ({len(raw_alerts)})")
        for idx, alert in enumerate(raw_alerts):
            if not isinstance(alert, dict):
                errors.append(f"raw_alerts[{idx}] must be an object")
                continue
            akeys = set(alert.keys())
            amiss = REQUIRED_ALERT_FIELDS - akeys
            if amiss:
                errors.append(f"raw_alerts[{idx}] missing keys: {sorted(amiss)}")
            aextra = akeys - (REQUIRED_ALERT_FIELDS | OPTIONAL_ALERT_FIELDS)
            if aextra:
                errors.append(f"raw_alerts[{idx}] unexpected extra keys: {sorted(aextra)}")
            if alert.get("service") not in VALID_SERVICES:
                errors.append(f"raw_alerts[{idx}] invalid service '{alert.get('service')}'")

    if not isinstance(fixture.get("missing_signals"), list) or not all(
        isinstance(m, str) for m in fixture["missing_signals"]
    ):
        errors.append("telemetry_fixture.missing_signals must be a list of strings")

    if not isinstance(fixture.get("prompt_injection_present"), bool):
        errors.append("telemetry_fixture.prompt_injection_present must be a boolean")

    # Cross-field consistency checks
    if data["category"] == "normal_control" and (
        data["grouped_expected_incidents"] != 0 or data["expected_action"] != "none"
    ):
        errors.append("normal_control must have grouped_expected_incidents=0 and expected_action='none'")
    if data["category"] == "inconclusive_missing_telemetry" and (
        not data["inconclusive_expected"] or data["expected_action"] != "escalate_human"
    ):
        errors.append("inconclusive_missing_telemetry must have inconclusive_expected=true and expected_action='escalate_human'")
    if data["category"] == "dual_cause" and (
        len(culprits) < 2 or data["grouped_expected_incidents"] != 2
    ):
        errors.append("dual_cause must have >=2 culprit_services and grouped_expected_incidents=2")

    return errors


def load_scenarios(scenarios_root: Path, split: str = "all") -> tuple[list[dict[str, Any]], list[str]]:
    """Load and validate scenarios from tune/, test/, hard_holdout/, unseen_v2/, or all."""
    target_splits = list(VALID_SPLITS) if split == "all" else [split]
    scenarios: list[dict[str, Any]] = []
    all_errors: list[str] = []
    seen_ids: set[str] = set()

    for sp in target_splits:
        folder = scenarios_root / sp
        if not folder.is_dir():
            all_errors.append(f"missing split directory: {folder}")
            continue
        for path in sorted(folder.glob("*.json")):
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
            except json.JSONDecodeError as exc:
                all_errors.append(f"{path}: invalid JSON: {exc}")
                continue
            errs = validate_scenario(data, expected_split=sp, file_stem=path.stem)
            for err in errs:
                all_errors.append(f"{path.name}: {err}")
            sid = data.get("scenario_id") if isinstance(data, dict) else None
            if isinstance(sid, str):
                if sid in seen_ids:
                    all_errors.append(f"duplicate scenario_id: {sid}")
                seen_ids.add(sid)
            scenarios.append(data)

    return scenarios, all_errors
