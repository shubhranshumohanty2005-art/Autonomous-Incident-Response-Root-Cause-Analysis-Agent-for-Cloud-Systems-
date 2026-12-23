"""Robust z-score (median / MAD) anomaly detector baseline."""

from __future__ import annotations

import time
from collections.abc import Sequence
from datetime import datetime

import numpy as np

from .types import DetectionOutput

_MAD_CONSISTENCY_CONSTANT = 0.6744897501960817


class RobustZScoreDetector:
    """Baseline univariate anomaly detector using rolling or global median/MAD z-scores."""

    def __init__(
        self,
        *,
        z_threshold: float = 3.5,
        window_size: int | None = 60,
        min_periods: int = 12,
    ) -> None:
        if z_threshold <= 0:
            raise ValueError("z_threshold must be > 0")
        if window_size is not None and window_size < 5:
            raise ValueError("window_size must be >= 5 or None")
        self.name = "robust_zscore_baseline"
        self.z_threshold = z_threshold
        self.window_size = window_size
        self.min_periods = min_periods
        self.params: dict[str, object] = {
            "z_threshold": z_threshold,
            "window_size": window_size,
            "min_periods": min_periods,
        }

    @staticmethod
    def _robust_scale(arr: np.ndarray) -> tuple[float, float]:
        median = float(np.median(arr))
        mad = float(np.median(np.abs(arr - median)))
        if mad > 1e-9:
            return median, mad / _MAD_CONSISTENCY_CONSTANT
        # Safe fallback when MAD is zero (e.g., flat or quantized metrics).
        mean_ad = float(np.mean(np.abs(arr - median)))
        if mean_ad > 1e-9:
            return median, mean_ad * 1.253314
        std = float(np.std(arr))
        return median, max(std, 1e-6)

    def detect(
        self,
        values: Sequence[float],
        timestamps: Sequence[datetime] | None = None,
    ) -> DetectionOutput:
        del timestamps
        start = time.perf_counter()
        arr = np.asarray(values, dtype=float)
        n = len(arr)
        if n == 0:
            return DetectionOutput(self.name, [], [], 0.0)

        scores = np.zeros(n, dtype=float)
        global_median, global_scale = self._robust_scale(arr)

        if self.window_size is None or n <= self.min_periods:
            scores = np.abs(arr - global_median) / global_scale
        else:
            for i in range(n):
                if i < self.min_periods:
                    ref = arr[: max(self.min_periods, min(n, self.window_size))]
                else:
                    left = max(0, i - self.window_size)
                    ref = arr[left:i]
                med, scale = self._robust_scale(ref)
                scores[i] = abs(arr[i] - med) / scale

        preds = (scores >= self.z_threshold).astype(int)
        elapsed_ms = (time.perf_counter() - start) * 1000.0
        return DetectionOutput(
            detector_name=self.name,
            scores=[float(s) for s in scores],
            predictions=[int(p) for p in preds],
            latency_ms=round(elapsed_ms, 3),
        )
