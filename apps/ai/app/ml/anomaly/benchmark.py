"""Standardized NAB-style anomaly benchmarking harness with MLflow tracking & promotion."""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

import mlflow

from app.ml.datasets import BenchmarkSeries, SyntheticDataset

from .baseline import RobustZScoreDetector
from .types import AnomalyDetector


@dataclass(frozen=True)
class DetectorMetrics:
    """Aggregate evaluation metrics across a benchmark dataset."""

    detector_name: str
    precision: float
    recall: float
    f1: float
    fpr: float
    nab_score_approx: float
    avg_latency_ms: float
    is_baseline: bool
    promoted: bool
    promotion_reason: str
    available: bool = True
    params: dict[str, object] | None = None


@dataclass(frozen=True)
class BenchmarkReport:
    """Full comparison report across all evaluated detectors."""

    dataset_name: str
    is_synthetic: bool
    baseline_name: str
    baseline_f1: float
    mlflow_tracking_uri: str | None
    mlflow_experiment: str | None
    results: list[DetectorMetrics]

    def to_markdown_table(self) -> str:
        header = (
            "| Detector | Precision | Recall | F1 | FPR | NAB~ | Latency/series (ms) "
            "| Status | Note |"
        )
        sep = "| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- | :--- |"
        rows = [header, sep]
        for r in self.results:
            if not r.available:
                status = "unavailable"
            elif r.is_baseline:
                status = "baseline"
            elif r.promoted:
                status = "PROMOTED"
            else:
                status = "rejected"
            rows.append(
                f"| `{r.detector_name}` | {r.precision:.4f} | {r.recall:.4f} | {r.f1:.4f} "
                f"| {r.fpr:.4f} | {r.nab_score_approx:.2f} | {r.avg_latency_ms:.1f} "
                f"| {status} | {r.promotion_reason} |"
            )
        return "\n".join(rows)


def _sigmoid_nab_reward(relative_pos: float) -> float:
    """Simplified NAB standard-profile reward inside an anomaly window [-1, 0]."""
    # Early detection (relative_pos near -1) scores ~+1.0; late detection near 0 drops toward 0.
    return float(2.0 / (1.0 + math.exp(5.0 * relative_pos)) - 1.0)


def _compute_series_nab(
    preds: Sequence[int],
    windows: Sequence[tuple[int, int]],
) -> tuple[float, float, float]:
    """Return ``(raw_score, null_score, optimal_score)`` for one series."""
    fn_penalty = -1.0
    fp_penalty = -0.11
    raw = 0.0
    null_score = fn_penalty * len(windows)
    optimal = float(len(windows))

    covered_indices: set[int] = set()
    for start, end in windows:
        width = max(1, end - start + 1)
        covered_indices.update(range(start, end + 1))
        first_hit: int | None = None
        for idx in range(start, min(len(preds), end + 1)):
            if preds[idx] == 1:
                first_hit = idx
                break
        if first_hit is None:
            raw += fn_penalty
        else:
            rel = -1.0 + (first_hit - start) / width
            raw += _sigmoid_nab_reward(rel)

    for idx, p in enumerate(preds):
        if p == 1 and idx not in covered_indices:
            raw += fp_penalty

    return raw, null_score, optimal


def evaluate_detector(
    detector: AnomalyDetector,
    series_list: Sequence[BenchmarkSeries],
) -> tuple[float, float, float, float, float, float, bool]:
    """Evaluate a detector without any label leakage; return aggregate metrics."""
    tp = fp = fn = tn = 0
    total_latency = 0.0
    total_raw = total_null = total_opt = 0.0
    available = True

    for series in series_list:
        out = detector.detect(series.values, series.timestamps)
        if out.metadata.get("available") is False:
            available = False
        total_latency += out.latency_ms

        for pred, label in zip(out.predictions, series.labels, strict=True):
            if pred == 1 and label == 1:
                tp += 1
            elif pred == 1 and label == 0:
                fp += 1
            elif pred == 0 and label == 1:
                fn += 1
            else:
                tn += 1

        s_raw, s_null, s_opt = _compute_series_nab(out.predictions, series.anomaly_windows)
        total_raw += s_raw
        total_null += s_null
        total_opt += s_opt

    precision = tp / (tp + fp) if (tp + fp) > 0 else 0.0
    recall = tp / (tp + fn) if (tp + fn) > 0 else 0.0
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0
    fpr = fp / (fp + tn) if (fp + tn) > 0 else 0.0
    avg_latency = total_latency / max(1, len(series_list))

    if total_opt > total_null:
        nab_scaled = 100.0 * (total_raw - total_null) / (total_opt - total_null)
    else:
        nab_scaled = 0.0
    nab_scaled = max(-100.0, min(100.0, nab_scaled))

    return precision, recall, f1, fpr, nab_scaled, avg_latency, available


def _apply_promotion_rule(
    *,
    is_baseline: bool,
    available: bool,
    f1: float,
    baseline_f1: float,
) -> tuple[bool, str]:
    if not available:
        return False, "dependency unavailable"
    if is_baseline:
        return False, "reference baseline"
    if f1 > baseline_f1:
        return True, f"beats baseline F1 (+{f1 - baseline_f1:.4f})"
    return False, f"did not beat baseline F1 ({f1 - baseline_f1:+.4f})"


def run_benchmark(
    dataset: SyntheticDataset,
    detectors: Sequence[AnomalyDetector],
    *,
    baseline: AnomalyDetector | None = None,
    mlflow_tracking_dir: Path | None = Path("mlruns"),
    experiment_name: str = "opspilot-anomaly-benchmark",
    log_to_mlflow: bool = True,
) -> BenchmarkReport:
    """Run all detectors against the baseline, enforce F1 promotion rule, and log to MLflow."""
    base_detector = baseline or RobustZScoreDetector()
    all_detectors: list[tuple[AnomalyDetector, bool]] = [(base_detector, True)]
    for det in detectors:
        if det.name != base_detector.name:
            all_detectors.append((det, False))

    tracking_uri: str | None = None
    if log_to_mlflow and mlflow_tracking_dir is not None:
        mlflow_tracking_dir.mkdir(parents=True, exist_ok=True)
        tracking_uri = mlflow_tracking_dir.resolve().as_uri()
        mlflow.set_tracking_uri(tracking_uri)
        mlflow.set_experiment(experiment_name)

    raw_rows: list[
        tuple[AnomalyDetector, bool, tuple[float, float, float, float, float, float, bool]]
    ] = []
    for det, is_base in all_detectors:
        metrics_tuple = evaluate_detector(det, dataset.series)
        raw_rows.append((det, is_base, metrics_tuple))

    baseline_f1 = raw_rows[0][2][2]
    results: list[DetectorMetrics] = []

    for det, is_base, (precision, recall, f1, fpr, nab_score, avg_latency, available) in raw_rows:
        promoted, reason = _apply_promotion_rule(
            is_baseline=is_base,
            available=available,
            f1=f1,
            baseline_f1=baseline_f1,
        )
        metrics = DetectorMetrics(
            detector_name=det.name,
            precision=round(precision, 4),
            recall=round(recall, 4),
            f1=round(f1, 4),
            fpr=round(fpr, 4),
            nab_score_approx=round(nab_score, 2),
            avg_latency_ms=round(avg_latency, 3),
            is_baseline=is_base,
            promoted=promoted,
            promotion_reason=reason,
            available=available,
            params=dict(det.params),
        )
        results.append(metrics)

        if tracking_uri is not None:
            with mlflow.start_run(run_name=f"{dataset.dataset_name}__{det.name}"):
                mlflow.set_tag("dataset", dataset.dataset_name)
                mlflow.set_tag("is_synthetic", str(dataset.is_synthetic).lower())
                mlflow.set_tag("is_baseline", str(is_base).lower())
                mlflow.set_tag("promoted", str(promoted).lower())
                mlflow.set_tag("available", str(available).lower())
                mlflow.log_params(
                    {f"det_{k}": str(v) for k, v in det.params.items()}
                    | {"series_count": len(dataset.series)}
                )
                mlflow.log_metrics(
                    {
                        "precision": metrics.precision,
                        "recall": metrics.recall,
                        "f1": metrics.f1,
                        "fpr": metrics.fpr,
                        "nab_score_approx": metrics.nab_score_approx,
                        "avg_latency_ms": metrics.avg_latency_ms,
                        "f1_delta_vs_baseline": round(metrics.f1 - baseline_f1, 4),
                        "promoted_flag": 1.0 if promoted else 0.0,
                    }
                )

    return BenchmarkReport(
        dataset_name=dataset.dataset_name,
        is_synthetic=dataset.is_synthetic,
        baseline_name=base_detector.name,
        baseline_f1=round(baseline_f1, 4),
        mlflow_tracking_uri=tracking_uri,
        mlflow_experiment=experiment_name if tracking_uri else None,
        results=results,
    )
