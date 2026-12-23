"""Tests for incident severity/category classifier and capacity forecasting."""

from datetime import UTC, datetime, timedelta
from pathlib import Path

from app.ml.classifier import IncidentClassifier, rule_based_classify
from app.ml.forecast import CapacityForecaster


def test_classifier_untrained_uses_rules_fallback() -> None:
    clf = IncidentClassifier()
    pred = clf.predict("OOMKilled exit code 137 on checkout container")
    assert pred.used_fallback is True
    assert pred.severity == "critical"
    assert pred.category == "oom"


def test_classifier_fit_predict_and_low_confidence_fallback(tmp_path: Path) -> None:
    clf = IncidentClassifier(confidence_threshold=0.5)
    metrics = clf.fit()
    assert metrics["is_fixture_dataset"] == 1.0
    assert metrics["sample_count"] >= 40
    assert 0.0 <= metrics["category_cv_accuracy"] <= 1.0

    pred = clf.predict("checkout HTTP 504 upstream timeout waiting on payment service")
    assert pred.category == "latency"
    assert pred.severity in {"high", "critical", "medium"}

    # Ambiguous out-of-distribution text triggers deterministic fallback cleanly.
    ambig = clf.predict("xyzzy foobar blip")
    assert ambig.used_fallback is True

    # Roundtrip joblib save/load
    model_path = tmp_path / "classifier.joblib"
    clf.save(model_path)
    loaded = IncidentClassifier.load(model_path)
    pred2 = loaded.predict("slow query detected holding lock wait timeout exceeded")
    assert pred2.category == "database"

    fb = rule_based_classify("connection_pool_exhausted deadlock on orders database")
    assert fb.category == "database"
    assert fb.used_fallback is True


def test_capacity_forecaster_detects_threshold_breach() -> None:
    t0 = datetime(2026, 1, 1, 12, 0, tzinfo=UTC)
    values = [55.0 + i * 0.9 for i in range(30)]  # ends at 81.1%, climbs past 85% quickly
    timestamps = [t0 + timedelta(minutes=5 * i) for i in range(30)]

    forecaster = CapacityForecaster(lookback=25, use_prophet=False)
    result = forecaster.forecast(
        values,
        timestamps=timestamps,
        metric_name="checkout_memory_percent",
        horizon_steps=12,
        step_minutes=5.0,
        threshold=85.0,
    )
    assert result.method == "rolling_linear_trend"
    assert len(result.points) == 12
    assert result.slope_per_step > 0.8
    assert result.warning is not None
    assert result.warning.threshold == 85.0
    assert result.warning.lead_time_minutes <= 35.0


def test_capacity_forecaster_flat_series_no_warning() -> None:
    values = [40.0 + (i % 2) * 0.2 for i in range(30)]
    result = CapacityForecaster(use_prophet=False).forecast(
        values,
        horizon_steps=10,
        threshold=85.0,
    )
    assert result.warning is None
