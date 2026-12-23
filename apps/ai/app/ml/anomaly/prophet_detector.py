"""Prophet residual anomaly detector with clean dependency handling."""

from __future__ import annotations

import logging
import time
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any, cast

import numpy as np
import pandas as pd

from .types import DetectionOutput

logger = logging.getLogger(__name__)


def is_prophet_available() -> bool:
    """Return True if ``prophet`` can be imported in the active Python environment."""
    try:
        import prophet  # noqa: F401

        return True
    except Exception:
        return False


class ProphetResidualDetector:
    """Detects anomalies from standardized residuals of a Prophet forecast fit."""

    def __init__(
        self,
        *,
        residual_z_threshold: float = 3.2,
        interval_width: float = 0.95,
        changepoint_prior_scale: float = 0.05,
        daily_seasonality: bool | str = "auto",
    ) -> None:
        if residual_z_threshold <= 0:
            raise ValueError("residual_z_threshold must be > 0")
        self.name = "prophet_residual"
        self.residual_z_threshold = residual_z_threshold
        self.interval_width = interval_width
        self.changepoint_prior_scale = changepoint_prior_scale
        self.daily_seasonality = daily_seasonality
        self.params: dict[str, object] = {
            "residual_z_threshold": residual_z_threshold,
            "interval_width": interval_width,
            "changepoint_prior_scale": changepoint_prior_scale,
            "daily_seasonality": daily_seasonality,
        }

    def detect(
        self,
        values: Sequence[float],
        timestamps: Sequence[datetime] | None = None,
    ) -> DetectionOutput:
        start = time.perf_counter()
        arr = np.asarray(values, dtype=float)
        n = len(arr)
        if n == 0:
            return DetectionOutput(self.name, [], [], 0.0)
        if n < 24:
            return DetectionOutput(
                self.name,
                [0.0] * n,
                [0] * n,
                round((time.perf_counter() - start) * 1000.0, 3),
                metadata={"skipped": True, "reason": "series_too_short"},
            )

        try:
            from prophet import Prophet
        except Exception as exc:
            logger.warning("Prophet dependency unavailable: %s", exc)
            return DetectionOutput(
                detector_name=self.name,
                scores=[0.0] * n,
                predictions=[0] * n,
                latency_ms=round((time.perf_counter() - start) * 1000.0, 3),
                metadata={"available": False, "error": str(exc)},
            )

        if timestamps is None:
            t0 = datetime(2026, 1, 1, tzinfo=UTC)
            ds = [t0 + timedelta(minutes=5 * i) for i in range(n)]
        else:
            ds = [ts.astimezone(UTC).replace(tzinfo=None) for ts in timestamps]

        # Silence verbose cmdstanpy INFO logging.
        logging.getLogger("cmdstanpy").setLevel(logging.WARNING)
        logging.getLogger("prophet").setLevel(logging.WARNING)

        df = pd.DataFrame({"ds": ds, "y": arr})
        try:
            model = Prophet(
                interval_width=self.interval_width,
                changepoint_prior_scale=self.changepoint_prior_scale,
                daily_seasonality=cast(Any, self.daily_seasonality),
                weekly_seasonality=False,
                yearly_seasonality=False,
            )
            model.fit(df)
            pred_df = model.predict(df)
        except Exception as exc:
            logger.warning("Prophet fit failed: %s", exc)
            return DetectionOutput(
                detector_name=self.name,
                scores=[0.0] * n,
                predictions=[0] * n,
                latency_ms=round((time.perf_counter() - start) * 1000.0, 3),
                metadata={"available": False, "error": str(exc)},
            )

        yhat = pred_df["yhat"].to_numpy(dtype=float)
        residuals = np.abs(arr - yhat)
        med_r = float(np.median(residuals))
        mad_r = float(np.median(np.abs(residuals - med_r)))
        scale = (
            (mad_r / 0.6744897501960817)
            if mad_r > 1e-9
            else max(float(np.std(residuals)), 1e-6)
        )
        scores = residuals / scale
        preds = (scores >= self.residual_z_threshold).astype(int)

        elapsed_ms = (time.perf_counter() - start) * 1000.0
        return DetectionOutput(
            detector_name=self.name,
            scores=[float(s) for s in scores],
            predictions=[int(p) for p in preds],
            latency_ms=round(elapsed_ms, 3),
            metadata={"available": True},
        )
