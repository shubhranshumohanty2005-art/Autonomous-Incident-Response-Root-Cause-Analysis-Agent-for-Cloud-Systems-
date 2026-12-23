"""Transparent Root-Cause Analysis (RCA) dependency graph and weighted scoring."""

from .graph import DependencyGraph
from .scoring import (
    DEFAULT_WEIGHTS,
    CandidateSignals,
    RankedCandidate,
    compute_deploy_proximity,
    compute_onset_scores,
    score_candidates,
)

__all__ = [
    "DEFAULT_WEIGHTS",
    "CandidateSignals",
    "DependencyGraph",
    "RankedCandidate",
    "compute_deploy_proximity",
    "compute_onset_scores",
    "score_candidates",
]
