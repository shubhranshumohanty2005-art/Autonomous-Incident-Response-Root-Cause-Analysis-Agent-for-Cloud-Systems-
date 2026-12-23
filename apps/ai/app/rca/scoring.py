"""Transparent, deterministic weighted Root-Cause Analysis (RCA) scoring engine.

The LLM explains the computed scores — it NEVER invents or overrides them.

Weights (sum = 1.00):
- ``anomaly_strength`` (0.25): normalized magnitude of metric/error anomaly for the service
- ``onset_order``      (0.20): earlier anomaly/alert onset scores higher (1.0 = earliest)
- ``graph_position``   (0.15): downstream dependency whose failure explains alerting callers
- ``deploy_proximity`` (0.18): recency of a deployment before incident onset
- ``log_novelty``      (0.12): spiking/newly discovered Drain3 log templates
- ``similar_incident`` (0.10): strength of matching historical postmortem / runbook retrieval
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime

from app.schemas.contracts import ScoreBreakdown

from .graph import DependencyGraph

DEFAULT_WEIGHTS: dict[str, float] = {
    "anomaly_strength": 0.25,
    "onset_order": 0.20,
    "graph_position": 0.15,
    "deploy_proximity": 0.18,
    "log_novelty": 0.12,
    "similar_incident": 0.10,
}

# Sanity check at import time so weights always sum to 1.0.
if abs(sum(DEFAULT_WEIGHTS.values()) - 1.0) > 1e-9:
    raise RuntimeError("DEFAULT_WEIGHTS must sum to 1.0")


@dataclass(frozen=True)
class CandidateSignals:
    """Normalized factual signals observed for a single candidate culprit service."""

    service: str
    anomaly_strength: float = 0.0
    onset_at: datetime | None = None
    deploy_minutes_before: float | None = None
    log_novelty: float = 0.0
    similar_incident: float = 0.0
    evidence_ids: tuple[str, ...] = ()
    counter_evidence_ids: tuple[str, ...] = ()
    summary_hint: str = ""


@dataclass(frozen=True)
class RankedCandidate:
    """Deterministically scored and ranked RCA hypothesis candidate."""

    service: str
    rank: int
    score: float
    breakdown: ScoreBreakdown
    weights_used: dict[str, float]
    evidence_ids: list[str] = field(default_factory=list)
    counter_evidence_ids: list[str] = field(default_factory=list)
    summary: str = ""


def _clamp01(value: float) -> float:
    return round(max(0.0, min(1.0, float(value))), 4)


def compute_deploy_proximity(
    minutes_before: float | None,
    *,
    max_window_min: float = 120.0,
) -> float:
    """Decay deployment proximity linearly from 1.0 (just deployed) to 0.0 (> window)."""
    if minutes_before is None or minutes_before < 0:
        return 0.0
    if minutes_before >= max_window_min:
        return 0.0
    return _clamp01(1.0 - (minutes_before / max_window_min))


def compute_onset_scores(candidates: Sequence[CandidateSignals]) -> dict[str, float]:
    """Rank candidate onset timestamps so the earliest failing service receives 1.0."""
    with_ts = [c for c in candidates if c.onset_at is not None]
    if not with_ts:
        return {c.service: 0.0 for c in candidates}
    if len(with_ts) == 1:
        only = with_ts[0].service
        return {c.service: (1.0 if c.service == only else 0.0) for c in candidates}

    timestamps = [c.onset_at.timestamp() for c in with_ts if c.onset_at is not None]
    earliest = min(timestamps)
    latest = max(timestamps)
    span = latest - earliest

    scores: dict[str, float] = {}
    for c in candidates:
        if c.onset_at is None:
            scores[c.service] = 0.0
        elif span <= 1e-6:
            scores[c.service] = 1.0
        else:
            scores[c.service] = _clamp01(1.0 - (c.onset_at.timestamp() - earliest) / span)
    return scores


def score_candidates(
    candidates: Sequence[CandidateSignals],
    graph: DependencyGraph,
    *,
    alerting_services: Sequence[str] | None = None,
    weights: Mapping[str, float] | None = None,
) -> list[RankedCandidate]:
    """Compute transparent weighted RCA scores and return candidates sorted descending."""
    if not candidates:
        return []

    raw_weights = dict(weights or DEFAULT_WEIGHTS)
    total_w = sum(max(0.0, v) for v in raw_weights.values())
    if total_w <= 0.0:
        raise ValueError("RCA weights must have positive sum")
    norm_weights = {k: max(0.0, float(v)) / total_w for k, v in raw_weights.items()}

    alerts = list(alerting_services or [c.service for c in candidates if c.anomaly_strength >= 0.3])
    onset_map = compute_onset_scores(candidates)

    scored: list[RankedCandidate] = []
    for c in candidates:
        anomaly = _clamp01(c.anomaly_strength)
        onset = _clamp01(onset_map.get(c.service, 0.0))
        graph_pos = _clamp01(graph.graph_position_score(c.service, alerts))
        deploy_prox = compute_deploy_proximity(c.deploy_minutes_before)
        log_nov = _clamp01(c.log_novelty)
        sim_inc = _clamp01(c.similar_incident)

        weighted_score = (
            norm_weights.get("anomaly_strength", 0.0) * anomaly
            + norm_weights.get("onset_order", 0.0) * onset
            + norm_weights.get("graph_position", 0.0) * graph_pos
            + norm_weights.get("deploy_proximity", 0.0) * deploy_prox
            + norm_weights.get("log_novelty", 0.0) * log_nov
            + norm_weights.get("similar_incident", 0.0) * sim_inc
        )
        total = _clamp01(weighted_score)
        breakdown = ScoreBreakdown(
            anomalyStrength=anomaly,
            onsetOrder=onset,
            graphPosition=graph_pos,
            deployProximity=deploy_prox,
            logNovelty=log_nov,
            similarIncident=sim_inc,
        )
        summary = c.summary_hint or (
            f"{c.service} scored {total:.2f} (anomaly={anomaly:.2f}, onset={onset:.2f}, "
            f"graph={graph_pos:.2f}, deploy={deploy_prox:.2f}, log={log_nov:.2f}, "
            f"similar={sim_inc:.2f})"
        )
        scored.append(
            RankedCandidate(
                service=c.service,
                rank=1,
                score=total,
                breakdown=breakdown,
                weights_used={k: round(v, 4) for k, v in norm_weights.items()},
                evidence_ids=list(dict.fromkeys(c.evidence_ids)),
                counter_evidence_ids=list(dict.fromkeys(c.counter_evidence_ids)),
                summary=summary,
            )
        )

    scored.sort(
        key=lambda r: (
            r.score,
            r.breakdown.onsetOrder,
            r.breakdown.graphPosition,
            r.breakdown.anomalyStrength,
        ),
        reverse=True,
    )
    return [
        RankedCandidate(
            service=item.service,
            rank=idx,
            score=item.score,
            breakdown=item.breakdown,
            weights_used=item.weights_used,
            evidence_ids=item.evidence_ids,
            counter_evidence_ids=item.counter_evidence_ids,
            summary=item.summary,
        )
        for idx, item in enumerate(scored, start=1)
    ]
