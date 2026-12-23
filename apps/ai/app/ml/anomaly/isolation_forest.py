"""Isolation Forest anomaly detector using rolling-window engineered features."""

from __future__ import annotations

import time
from collections.abc import Sequence
from datetime import datetime

import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest
from sklearn.preprocessing import RobustScaler

from .types import DetectionOutput


def _build_rolling_features(values: np.ndarray, window: int) -> np.ndarray:
    series = pd.Series(values, dtype=float)
    roll_mean = series.rolling(window=window, min_periods=1).mean()
    roll_std = series.rolling(window=window, min_periods=1).std().fillna(0.0)
    roll_med = series.rolling(window=window, min_periods=1).median()
    delta_1 = series.diff(1).fillna(0.0)
    diff_med = series - roll_med
    z_local = (series - roll_mean) / (roll_std.replace(0.0, 1e-6))
    features = np.column_stack(
        [
            series.to_numpy(),
            roll_mean.to_numpy(),
            roll_std.to_numpy(),
            delta_1.to_numpy(),
            diff_med.to_numpy(),
            z_local.to_numpy(),
        ]
    )
    cleaned: np.ndarray = np.nan_to_num(features, nan=0.0, posinf=0.0, neginf=0.0)
    return cleaned


class IsolationForestDetector:
    """scikit-learn Isolation Forest operating on rolling statistical features."""

    def __init__(
        self,
        *,
        window_size: int = 12,
        contamination: float = 0.08,
        n_estimators: int = 100,
        random_state: int = 42,
    ) -> None:
        if window_size < 2:
            raise ValueError("window_size must be >= 2")
        if not (0.0 < contamination < 0.5):
            raise ValueError("contamination must be in (0, 0.5)")
        self.name = "isolation_forest"
        self.window_size = window_size
        self.contamination = contamination
        self.n_estimators = n_estimators
        self.random_state = random_state
        self.params: dict[str, object] = {
            "window_size": window_size,
            "contamination": contamination,
            "n_estimators": n_estimators,
            "random_state": random_state,
        }

    def detect(
        self,
        values: Sequence[float],
        timestamps: Sequence[datetime] | None = None,
    ) -> DetectionOutput:
        del timestamps
        start = time.perf_counter()
        arr = np.asarray(values, dtype=float)
        if len(arr) == 0:
            return DetectionOutput(self.name, [], [], 0.0)
        if len(arr) < 10:
            return DetectionOutput(
                self.name,
                [0.0] * len(arr),
                [0] * len(arr),
                round((time.perf_counter() - start) * 1000.0, 3),
                metadata={"skipped": True, "reason": "series_too_short"},
            )

        raw_features = _build_rolling_features(arr, self.window_size)
        scaler = RobustScaler()
        scaled = np.nan_to_num(scaler.fit_transform(raw_features), nan=0.0, posinf=0.0, neginf=0.0)

        model = IsolationForest(
            n_estimators=self.n_estimators,
            contamination=self.contamination,
            random_state=self.random_state,
            n_jobs=1,
        )
        raw_preds = model.fit_predict(scaled)
        # Higher score means more anomalous.
        anomaly_scores = -model.decision_function(scaled)
        preds = (raw_preds == -1).astype(int)
        elapsed_ms = (time.perf_counter() - start) * 1000.0
        return DetectionOutput(
            detector_name=self.name,
            scores=[float(s) for s in anomaly_scores],
            predictions=[int(p) for p in preds],
            latency_ms=round(elapsed_ms, 3),
        )
