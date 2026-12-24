"""Configurable env-backed thresholds for OpsPilot multi-agent investigation."""

from __future__ import annotations

import os
from dataclasses import dataclass


def _env_float(
    name: str,
    default: float,
    *,
    min_value: float = 0.0,
    max_value: float | None = None,
) -> float:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        val = float(raw.strip())
    except ValueError:
        return default
    if val < min_value:
        return min_value
    if max_value is not None and val > max_value:
        return max_value
    return val


@dataclass(frozen=True)
class InvestigationThresholds:
    """Thresholds controlling verdict classification, scoring, and action proposals.

    Defaults are calibrated strictly on ``eval/scenarios/tune/`` and unit tests.
    Every value can be overridden via environment variables.
    """

    # Critic / verdict classification
    min_confidence: float = 0.45
    quiet_max_anomaly: float = 0.25
    quiet_max_error_rate: float = 0.02
    quiet_max_log_error_ratio: float = 0.05
    counter_evidence_anomaly_max: float = 0.15

    # Metric anomaly normalization
    error_rate_anomaly_scale: float = 4.0
    latency_anomaly_scale_ms: float = 1000.0
    pod_restarts_anomaly_scale: float = 5.0
    memory_high_mb: float = 80.0
    memory_bytes_cutoff: float = 10_000.0

    # Log novelty weighting
    log_template_novelty_weight: float = 0.25
    log_error_ratio_weight: float = 0.50

    # Alert severity mapping
    severity_critical_score: float = 0.95
    severity_high_score: float = 0.80
    severity_medium_score: float = 0.55
    severity_low_score: float = 0.30
    severity_default_score: float = 0.20

    # Code change / deploy proximity
    deploy_after_start_grace_min: float = 5.0
    deploy_rollback_window_min: float = 60.0
    deploy_error_rate_threshold: float = 0.05
    deploy_log_novelty_threshold: float = 0.45
    deploy_min_anomaly_threshold: float = 0.35

    # Advisory action proposal triggers
    cpu_saturation_ratio: float = 0.75
    cpu_extreme_ratio: float = 0.90
    db_slowdown_ms: float = 400.0
    pod_restarts_action_threshold: float = 2.0

    # Specialist LLM note timeout fraction (leaves headroom before future timeout)
    llm_note_timeout_fraction: float = 0.5


def load_thresholds_from_env() -> InvestigationThresholds:
    """Build ``InvestigationThresholds`` with environment-variable overrides."""
    return InvestigationThresholds(
        min_confidence=_env_float("RCA_MIN_CONFIDENCE", 0.45, min_value=0.0, max_value=1.0),
        quiet_max_anomaly=_env_float("RCA_QUIET_MAX_ANOMALY", 0.25, min_value=0.0, max_value=1.0),
        quiet_max_error_rate=_env_float(
            "RCA_QUIET_MAX_ERROR_RATE", 0.02, min_value=0.0, max_value=1.0
        ),
        quiet_max_log_error_ratio=_env_float(
            "RCA_QUIET_MAX_LOG_ERROR_RATIO", 0.05, min_value=0.0, max_value=1.0
        ),
        counter_evidence_anomaly_max=_env_float(
            "RCA_COUNTER_EVIDENCE_ANOMALY_MAX", 0.15, min_value=0.0, max_value=1.0
        ),
        error_rate_anomaly_scale=_env_float("RCA_ERROR_RATE_SCALE", 4.0, min_value=0.1),
        latency_anomaly_scale_ms=_env_float("RCA_LATENCY_SCALE_MS", 1000.0, min_value=1.0),
        pod_restarts_anomaly_scale=_env_float("RCA_POD_RESTARTS_SCALE", 5.0, min_value=0.1),
        memory_high_mb=_env_float("RCA_MEMORY_HIGH_MB", 80.0, min_value=1.0),
        log_template_novelty_weight=_env_float(
            "RCA_LOG_TEMPLATE_NOVELTY_WEIGHT", 0.25, min_value=0.0, max_value=1.0
        ),
        log_error_ratio_weight=_env_float(
            "RCA_LOG_ERROR_RATIO_WEIGHT", 0.50, min_value=0.0, max_value=1.0
        ),
        deploy_after_start_grace_min=_env_float("RCA_DEPLOY_GRACE_MIN", 5.0, min_value=0.0),
        deploy_rollback_window_min=_env_float(
            "RCA_DEPLOY_ROLLBACK_WINDOW_MIN", 60.0, min_value=1.0
        ),
        deploy_error_rate_threshold=_env_float(
            "RCA_DEPLOY_ERROR_RATE_THRESHOLD", 0.05, min_value=0.0, max_value=1.0
        ),
        deploy_log_novelty_threshold=_env_float(
            "RCA_DEPLOY_LOG_NOVELTY_THRESHOLD", 0.45, min_value=0.0, max_value=1.0
        ),
        deploy_min_anomaly_threshold=_env_float(
            "RCA_DEPLOY_MIN_ANOMALY_THRESHOLD", 0.35, min_value=0.0, max_value=1.0
        ),
        cpu_saturation_ratio=_env_float(
            "RCA_CPU_SATURATION_RATIO", 0.75, min_value=0.1, max_value=1.0
        ),
        cpu_extreme_ratio=_env_float("RCA_CPU_EXTREME_RATIO", 0.90, min_value=0.1, max_value=1.0),
        db_slowdown_ms=_env_float("RCA_DB_SLOWDOWN_MS", 400.0, min_value=1.0),
        pod_restarts_action_threshold=_env_float(
            "RCA_POD_RESTARTS_ACTION_THRESHOLD", 2.0, min_value=1.0
        ),
        llm_note_timeout_fraction=_env_float(
            "RCA_LLM_NOTE_TIMEOUT_FRACTION", 0.5, min_value=0.1, max_value=0.9
        ),
    )
