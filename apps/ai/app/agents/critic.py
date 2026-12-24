"""Critic / verifier node enforcing real evidence IDs and 3-way verdicts."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

from app.schemas.contracts import Hypothesis, InvestigationVerdict

from .settings import InvestigationThresholds


@dataclass(frozen=True)
class CriticVerdict:
    """Result of deterministic + policy verification over candidate hypotheses."""

    hypotheses: list[Hypothesis]
    inconclusive: bool
    root_cause: str | None
    confidence: float
    summary: str
    rejected_count: int
    stripped_evidence_ids: int
    verdict: InvestigationVerdict = "inconclusive"


def _strip_and_verify_evidence(
    hypotheses: Sequence[Hypothesis],
    valid_evidence_ids: set[str],
    *,
    min_confidence: float,
    force_status: str | None = None,
    force_note: str | None = None,
) -> tuple[list[Hypothesis], int, int]:
    """Strip unverified evidence IDs from every hypothesis and compute critic status."""
    verified: list[Hypothesis] = []
    rejected_count = 0
    stripped_total = 0

    for hyp in hypotheses:
        real_ev = [eid for eid in hyp.evidenceIds if eid in valid_evidence_ids]
        real_counter = [eid for eid in hyp.counterEvidenceIds if eid in valid_evidence_ids]
        stripped_this = (len(hyp.evidenceIds) - len(real_ev)) + (
            len(hyp.counterEvidenceIds) - len(real_counter)
        )
        stripped_total += stripped_this

        if not real_ev:
            status = "rejected"
            note = (
                "Rejected by critic: lacks any valid existing supporting evidence ID."
                if not hyp.evidenceIds
                else "Rejected by critic: cited evidence ID(s) do not exist in collected evidence."
            )
            rejected_count += 1
        elif force_status is not None:
            status = force_status
            note = force_note or "Downgraded by critic policy gate."
        elif len(real_counter) >= len(real_ev):
            status = "weak"
            note = (
                f"Downgraded by critic: {len(real_counter)} counter-evidence item(s) "
                f"challenge {len(real_ev)} supporting item(s)."
            )
        elif hyp.score < min_confidence:
            status = "weak"
            note = (
                f"Downgraded by critic: weighted score {hyp.score:.2f} is below "
                f"confidence threshold {min_confidence:.2f}."
            )
        else:
            status = "supported"
            note = (
                f"Verified by critic: {len(real_ev)} valid evidence ID(s) "
                f"and {len(real_counter)} counter-evidence item(s)."
            )

        if stripped_this > 0 and status != "rejected":
            note += " Unverified evidence IDs were removed."

        verified.append(
            hyp.model_copy(
                update={
                    "evidenceIds": list(dict.fromkeys(real_ev)),
                    "counterEvidenceIds": list(dict.fromkeys(real_counter)),
                    "criticStatus": status,
                    "criticNote": note,
                }
            )
        )
    return verified, rejected_count, stripped_total


def verify_hypotheses(
    hypotheses: Sequence[Hypothesis],
    valid_evidence_ids: set[str],
    *,
    min_confidence: float | None = None,
    missing_signals: Sequence[str] = (),
    telemetry_present: bool = True,
    alert_count: int = 0,
    max_anomaly: float | None = None,
    max_error_rate: float | None = None,
    max_log_error_ratio: float | None = None,
    thresholds: InvestigationThresholds | None = None,
) -> CriticVerdict:
    """Reject claims lacking real evidence IDs and emit explicit 3-way verdict.

    Verdict rules:
    - ``inconclusive``: missing/degraded telemetry signals (``missing_signals`` non-empty or
      ``telemetry_present=False``) OR insufficient/weak/rejected evidence.
    - ``no_incident``: telemetry IS present, zero missing signals, zero active alerts, and all
      observed metrics/logs remain below quiet thresholds.
    - ``fault``: telemetry is active and at least one hypothesis is supported by real evidence
      with weighted score >= ``min_confidence``.
    """
    th = thresholds or InvestigationThresholds()
    effective_min_conf = th.min_confidence if min_confidence is None else min_confidence

    # 1. Missing or degraded telemetry -> strictly inconclusive (never no_incident!).
    cleaned_missing = [s.strip() for s in missing_signals if str(s).strip()]
    if cleaned_missing or not telemetry_present:
        missing_desc = (
            ", ".join(cleaned_missing) if cleaned_missing else "no telemetry signals collected"
        )
        verified, rejected_count, stripped_total = _strip_and_verify_evidence(
            hypotheses,
            valid_evidence_ids,
            min_confidence=effective_min_conf,
            force_status="weak",
            force_note=f"Insufficient telemetry ({missing_desc}); marked inconclusive.",
        )
        return CriticVerdict(
            hypotheses=verified,
            inconclusive=True,
            root_cause=None,
            confidence=0.0,
            summary=f"Missing or degraded telemetry ({missing_desc}); returning inconclusive.",
            rejected_count=rejected_count,
            stripped_evidence_ids=stripped_total,
            verdict="inconclusive",
        )

    # 2. Telemetry IS present and quiet -> explicit no_incident (NOT inconclusive!).
    is_quiet = (
        alert_count == 0
        and max_anomaly is not None
        and max_anomaly < th.quiet_max_anomaly
        and (max_error_rate is None or max_error_rate < th.quiet_max_error_rate)
        and (max_log_error_ratio is None or max_log_error_ratio < th.quiet_max_log_error_ratio)
    )
    if is_quiet:
        err_val = max_error_rate if max_error_rate is not None else 0.0
        verified, rejected_count, stripped_total = _strip_and_verify_evidence(
            hypotheses,
            valid_evidence_ids,
            min_confidence=effective_min_conf,
            force_status="weak",
            force_note=(
                f"Quiet baseline: anomaly={max_anomaly:.2f} < {th.quiet_max_anomaly:.2f} "
                f"and error_rate={err_val:.3f} < {th.quiet_max_error_rate:.3f}."
            ),
        )
        return CriticVerdict(
            hypotheses=verified,
            inconclusive=False,
            root_cause=None,
            confidence=0.0,
            summary=(
                f"Telemetry present and quiet (max_anomaly={max_anomaly:.2f}, "
                f"max_error_rate={err_val:.3f}, alerts=0); no active incident detected."
            ),
            rejected_count=rejected_count,
            stripped_evidence_ids=stripped_total,
            verdict="no_incident",
        )

    # 3. Standard hypothesis verification over active evidence.
    if not hypotheses:
        return CriticVerdict(
            hypotheses=[],
            inconclusive=True,
            root_cause=None,
            confidence=0.0,
            summary="No candidate hypotheses produced; marked inconclusive.",
            rejected_count=0,
            stripped_evidence_ids=0,
            verdict="inconclusive",
        )

    verified, rejected_count, stripped_total = _strip_and_verify_evidence(
        hypotheses,
        valid_evidence_ids,
        min_confidence=effective_min_conf,
    )

    supported = [h for h in verified if h.criticStatus == "supported"]
    if supported:
        top = max(supported, key=lambda h: h.score)
        return CriticVerdict(
            hypotheses=verified,
            inconclusive=False,
            root_cause=top.culprit,
            confidence=round(top.score, 4),
            summary=(
                f"Critic supported culprit '{top.culprit}' (score={top.score:.2f}, "
                f"evidence={len(top.evidenceIds)})."
            ),
            rejected_count=rejected_count,
            stripped_evidence_ids=stripped_total,
            verdict="fault",
        )

    best = max(verified, key=lambda h: h.score)
    return CriticVerdict(
        hypotheses=verified,
        inconclusive=True,
        root_cause=None,
        confidence=round(best.score if best.criticStatus != "rejected" else 0.0, 4),
        summary=(
            f"Insufficient verified evidence (best={best.culprit} score={best.score:.2f}, "
            f"status={best.criticStatus}); returning inconclusive."
        ),
        rejected_count=rejected_count,
        stripped_evidence_ids=stripped_total,
        verdict="inconclusive",
    )
