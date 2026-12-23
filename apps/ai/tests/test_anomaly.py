"""Tests for all 4 anomaly detectors and MLflow benchmark promotion rule."""

from pathlib import Path

from app.ml.anomaly import (
    IsolationForestDetector,
    LSTMAutoencoderDetector,
    ProphetResidualDetector,
    RobustZScoreDetector,
    run_benchmark,
)
from app.ml.anomaly.benchmark import _apply_promotion_rule
from app.ml.datasets import BenchmarkSeries, SyntheticDataset, generate_synthetic_benchmark


def test_robust_zscore_detects_obvious_spike() -> None:
    values = [50.0 + (i % 3) * 0.2 for i in range(80)]
    values[60] = 120.0
    values[61] = 125.0
    out = RobustZScoreDetector(z_threshold=3.5, window_size=30).detect(values)
    assert len(out.predictions) == len(values)
    assert out.predictions[60] == 1
    assert out.predictions[61] == 1
    assert sum(out.predictions[:55]) == 0


def test_isolation_forest_outputs_valid_shape() -> None:
    ds = generate_synthetic_benchmark(length=140)
    sample = ds.series[0]
    out = IsolationForestDetector(window_size=8, contamination=0.08).detect(
        sample.values, sample.timestamps
    )
    assert len(out.scores) == len(sample.values)
    assert len(out.predictions) == len(sample.values)
    assert set(out.predictions).issubset({0, 1})
    assert out.latency_ms >= 0.0


def test_lstm_autoencoder_cpu_runs_and_scores() -> None:
    ds = generate_synthetic_benchmark(length=120)
    sample = ds.series[0]
    det = LSTMAutoencoderDetector(seq_len=12, hidden_dim=8, latent_dim=4, epochs=3)
    assert det.device_name == "cpu"
    out = det.detect(sample.values, sample.timestamps)
    assert len(out.scores) == len(sample.values)
    assert len(out.predictions) == len(sample.values)
    assert out.metadata.get("device") == "cpu"


def test_prophet_detector_graceful_handling() -> None:
    ds = generate_synthetic_benchmark(length=80)
    sample = ds.series[0]
    out = ProphetResidualDetector(daily_seasonality=False).detect(
        sample.values, sample.timestamps
    )
    assert len(out.scores) == len(sample.values)
    assert len(out.predictions) == len(sample.values)
    assert set(out.predictions).issubset({0, 1})


def test_promotion_rule_strictly_requires_beating_baseline_f1() -> None:
    promoted, reason = _apply_promotion_rule(
        is_baseline=False, available=True, f1=0.72, baseline_f1=0.70
    )
    assert promoted is True
    assert "beats" in reason

    rejected_tie, _ = _apply_promotion_rule(
        is_baseline=False, available=True, f1=0.70, baseline_f1=0.70
    )
    assert rejected_tie is False

    rejected_lower, _ = _apply_promotion_rule(
        is_baseline=False, available=True, f1=0.50, baseline_f1=0.70
    )
    assert rejected_lower is False

    rejected_unavail, _ = _apply_promotion_rule(
        is_baseline=False, available=False, f1=0.99, baseline_f1=0.50
    )
    assert rejected_unavail is False


def test_benchmark_logs_to_local_mlflow(tmp_path: Path) -> None:
    full_ds = generate_synthetic_benchmark(length=100)
    small_ds = SyntheticDataset(
        dataset_name="unit-test-synthetic",
        is_synthetic=True,
        series=full_ds.series[:2],
    )
    mlruns_dir = tmp_path / "mlruns"
    report = run_benchmark(
        dataset=small_ds,
        detectors=[IsolationForestDetector(n_estimators=25, window_size=8)],
        baseline=RobustZScoreDetector(window_size=30),
        mlflow_tracking_dir=mlruns_dir,
        experiment_name="unit-test-exp",
        log_to_mlflow=True,
    )
    assert report.is_synthetic is True
    assert len(report.results) == 2
    assert report.results[0].is_baseline is True
    assert report.results[0].promoted is False
    assert mlruns_dir.exists()
    table = report.to_markdown_table()
    assert "robust_zscore_baseline" in table
    assert "isolation_forest" in table
    assert isinstance(small_ds.series[0], BenchmarkSeries)
