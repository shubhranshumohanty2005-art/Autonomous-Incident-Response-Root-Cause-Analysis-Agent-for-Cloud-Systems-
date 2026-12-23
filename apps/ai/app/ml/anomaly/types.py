"""Shared interfaces and data structures for anomaly detectors."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Protocol


@dataclass(frozen=True)
class DetectionOutput:
    """Unsupervised anomaly detection output for a single time series."""

    detector_name: str
    scores: list[float]
    predictions: list[int]
    latency_ms: float
    metadata: dict[str, object] = field(default_factory=dict)


class AnomalyDetector(Protocol):
    """Protocol implemented by all OpsPilot anomaly detectors."""

    name: str
    params: dict[str, object]

    def detect(
        self,
        values: Sequence[float],
        timestamps: Sequence[datetime] | None = None,
    ) -> DetectionOutput: ...
