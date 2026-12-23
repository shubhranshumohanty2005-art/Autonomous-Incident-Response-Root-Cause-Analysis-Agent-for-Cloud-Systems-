"""Critic / verifier node enforcing real evidence IDs and counter-evidence checks."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

from app.schemas.contracts import Hypothesis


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


def verify_hypotheses(
    hypotheses: Sequence[Hypothesis],
    valid_evidence_ids: set[str],
    *,
    min_confidence: float = 0.45,
) -> CriticVerdict:
    """Reject any claim lacking real existing evidence IDs and evaluate counter-evidence.

    Guarantees:
    - Fabricated/unknown evidence IDs are stripped from every hypothesis.
    - Any hypothesis left with ZERO valid supporting evidence IDs is marked ``rejected``.
    - Strong counter-evidence downgrades a hypothesis to ``weak``.
    - Weak/rejected evidence produces ``inconclusive=True``.
    """
    if not hypotheses:
        return CriticVerdict(
            hypotheses=[],
            inconclusive=True,
            root_cause=None,
            confidence=0.0,
            summary="No candidate hypotheses produced; marked inconclusive.",
            rejected_count=0,
            stripped_evidence_ids=0,
        )

    verified: list[Hypothesis] = []
    rejected_count = 0
    stripped_total = 0

    for hyp in hypotheses:
        real_ev = [eid for eid in hyp.evidenceIds if eid in valid_evidence_ids]
        real_counter = [eid for eid in hyp.counterEvidenceIds if eid in valid_evidence_ids]
        stripped_total += (len(hyp.evidenceIds) - len(real_ev)) + (
            len(hyp.counterEvidenceIds) - len(real_counter)
        )

        if not real_ev:
            status = "rejected"
            note = (
                "Rejected by critic: lacks any valid existing supporting evidence ID."
                if not hyp.evidenceIds
                else "Rejected by critic: cited evidence ID(s) do not exist in collected evidence."
            )
            rejected_count += 1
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

        if stripped_total > 0 and status != "rejected":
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

    # Pick top supported hypothesis if one exists.
    supported = [h for h in verified if h.criticStatus == "supported"]
    if supported:
        top = max(supported, key=lambda h: h.score)
        inconclusive = False
        root_cause = top.culprit
        confidence = round(top.score, 4)
        summary = (
            f"Critic supported culprit '{top.culprit}' (score={top.score:.2f}, "
            f"evidence={len(top.evidenceIds)})."
        )
    else:
        best = max(verified, key=lambda h: h.score)
        inconclusive = True
        root_cause = None
        confidence = round(best.score if best.criticStatus != "rejected" else 0.0, 4)
        summary = (
            f"Insufficient verified evidence (best={best.culprit} score={best.score:.2f}, "
            f"status={best.criticStatus}); returning inconclusive."
        )

    return CriticVerdict(
        hypotheses=verified,
        inconclusive=inconclusive,
        root_cause=root_cause,
        confidence=confidence,
        summary=summary,
        rejected_count=rejected_count,
        stripped_evidence_ids=stripped_total,
    )
