"""Capacity forecasting and early-warning threshold breach detection."""

from __future__ import annotations

import logging
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import numpy as np
import pandas as pd

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class ForecastPoint:
    """Single forecasted horizon step with uncertainty interval."""

    step: int
    timestamp: datetime
    predicted: float
    lower: float
    upper: float


@dataclass(frozen=True)
class ThresholdBreachWarning:
    """Early-warning alert when forecasted capacity crosses an operational threshold."""

    metric_name: str
    threshold: float
    breach_step: int
    breach_timestamp: datetime
    predicted_value: float
    lead_time_minutes: float
    method: str


@dataclass(frozen=True)
class ForecastResult:
    """Output of a capacity forecast run."""

    metric_name: str
    method: str
    slope_per_step: float
    points: list[ForecastPoint]
    warning: ThresholdBreachWarning | None


def _forecast_linear_trend(
    values: Sequence[float],
    timestamps: Sequence[datetime],
    *,
    horizon_steps: int,
    step_minutes: float,
    lookback: int,
) -> tuple[list[ForecastPoint], float]:
    window = np.asarray(values[-lookback:], dtype=float)
    x = np.arange(len(window), dtype=float)
    slope, intercept = np.polyfit(x, window, deg=1)
    fitted = slope * x + intercept
    residuals = window - fitted
    resid_std = float(np.std(residuals, ddof=1)) if len(window) > 2 else 0.0

    last_ts = timestamps[-1]
    points: list[ForecastPoint] = []
    for k in range(1, horizon_steps + 1):
        pred = float(slope * (len(window) - 1 + k) + intercept)
        # Widen uncertainty interval mildly with forecast horizon.
        band = 1.96 * resid_std * np.sqrt(1.0 + k / max(1.0, float(len(window))))
        points.append(
            ForecastPoint(
                step=k,
                timestamp=last_ts + timedelta(minutes=step_minutes * k),
                predicted=round(pred, 4),
                lower=round(pred - float(band), 4),
                upper=round(pred + float(band), 4),
            )
        )
    return points, float(slope)


def _forecast_prophet(
    values: Sequence[float],
    timestamps: Sequence[datetime],
    *,
    horizon_steps: int,
    step_minutes: float,
) -> tuple[list[ForecastPoint], float]:
    from prophet import Prophet

    df = pd.DataFrame(
        {
            "ds": [ts.astimezone(UTC).replace(tzinfo=None) for ts in timestamps],
            "y": [float(v) for v in values],
        }
    )
    model = Prophet(
        daily_seasonality=len(values) >= 48,
        weekly_seasonality=False,
        yearly_seasonality=False,
        interval_width=0.95,
    )
    model.fit(df)
    freq_seconds = max(1, int(round(step_minutes * 60)))
    future = model.make_future_dataframe(periods=horizon_steps, freq=f"{freq_seconds}s")
    forecast_df = model.predict(future).tail(horizon_steps)

    last_ts = timestamps[-1]
    points: list[ForecastPoint] = []
    preds: list[float] = []
    for idx, row in enumerate(forecast_df.itertuples(index=False), start=1):
        pred = float(row.yhat)
        preds.append(pred)
        points.append(
            ForecastPoint(
                step=idx,
                timestamp=last_ts + timedelta(minutes=step_minutes * idx),
                predicted=round(pred, 4),
                lower=round(float(row.yhat_lower), 4),
                upper=round(float(row.yhat_upper), 4),
            )
        )
    slope = (preds[-1] - float(values[-1])) / max(1, horizon_steps)
    return points, float(slope)


class CapacityForecaster:
    """Forecasts resource utilization and flags imminent threshold breaches."""

    def __init__(self, *, lookback: int = 40, use_prophet: bool = False) -> None:
        if lookback < 5:
            raise ValueError("lookback must be >= 5")
        self.lookback = lookback
        self.use_prophet = use_prophet

    def forecast(
        self,
        values: Sequence[float],
        *,
        timestamps: Sequence[datetime] | None = None,
        metric_name: str = "memory_percent",
        horizon_steps: int = 12,
        step_minutes: float = 5.0,
        threshold: float | None = 85.0,
    ) -> ForecastResult:
        """Predict next ``horizon_steps`` points and detect threshold breach early warning."""
        if len(values) < 5:
            raise ValueError("At least 5 observations are required for forecasting")
        if horizon_steps < 1:
            raise ValueError("horizon_steps must be >= 1")

        if timestamps is None:
            now = datetime.now(UTC)
            ts_list = [
                now - timedelta(minutes=step_minutes * (len(values) - 1 - i))
                for i in range(len(values))
            ]
        else:
            if len(timestamps) != len(values):
                raise ValueError("timestamps and values must have the same length")
            ts_list = list(timestamps)

        method = "rolling_linear_trend"
        points: list[ForecastPoint]
        slope: float

        if self.use_prophet and len(values) >= 20:
            try:
                points, slope = _forecast_prophet(
                    values,
                    ts_list,
                    horizon_steps=horizon_steps,
                    step_minutes=step_minutes,
                )
                method = "prophet"
            except Exception as exc:
                logger.warning("Prophet forecast unavailable, using linear baseline: %s", exc)
                points, slope = _forecast_linear_trend(
                    values,
                    ts_list,
                    horizon_steps=horizon_steps,
                    step_minutes=step_minutes,
                    lookback=self.lookback,
                )
                method = "rolling_linear_trend_fallback"
        else:
            points, slope = _forecast_linear_trend(
                values,
                ts_list,
                horizon_steps=horizon_steps,
                step_minutes=step_minutes,
                lookback=self.lookback,
            )

        warning: ThresholdBreachWarning | None = None
        if threshold is not None:
            for pt in points:
                if pt.predicted >= threshold:
                    warning = ThresholdBreachWarning(
                        metric_name=metric_name,
                        threshold=float(threshold),
                        breach_step=pt.step,
                        breach_timestamp=pt.timestamp,
                        predicted_value=pt.predicted,
                        lead_time_minutes=round(pt.step * step_minutes, 2),
                        method=method,
                    )
                    break

        return ForecastResult(
            metric_name=metric_name,
            method=method,
            slope_per_step=round(slope, 4),
            points=points,
            warning=warning,
        )
