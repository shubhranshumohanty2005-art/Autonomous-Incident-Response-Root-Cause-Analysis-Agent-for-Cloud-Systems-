#!/usr/bin/env python3
"""Train anomaly detectors + incident classifier, log to MLflow, print real measured metrics."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
AI_APP_ROOT = REPO_ROOT / "apps" / "ai"
if str(AI_APP_ROOT) not in sys.path:
    sys.path.insert(0, str(AI_APP_ROOT))

from app.ml.anomaly import (
    IsolationForestDetector,
    LSTMAutoencoderDetector,
    ProphetResidualDetector,
    RobustZScoreDetector,
    is_prophet_available,
    run_benchmark,
)
from app.ml.classifier import IncidentClassifier
from app.ml.datasets import generate_synthetic_benchmark, load_nab_subset


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Benchmark anomaly detectors & train classifier")
    parser.add_argument(
        "--dataset",
        choices=["auto", "nab", "synthetic"],
        default="auto",
        help="Benchmark dataset source ('auto' uses downloaded NAB if present, else synthetic)",
    )
    parser.add_argument(
        "--nab-dir",
        default=str(REPO_ROOT / "data" / "raw" / "nab"),
        help="Path to downloaded NAB directory",
    )
    parser.add_argument(
        "--mlruns-dir",
        default=str(REPO_ROOT / "mlruns"),
        help="Local MLflow file tracking directory (gitignored)",
    )
    parser.add_argument(
        "--skip-prophet",
        action="store_true",
        help="Skip Prophet residual detector even if installed",
    )
    parser.add_argument(
        "--save-classifier",
        default=None,
        help="Optional output path to persist trained IncidentClassifier (.joblib)",
    )
    parser.add_argument(
        "--no-mlflow",
        action="store_true",
        help="Disable MLflow run logging",
    )
    args = parser.parse_args(argv)

    dataset = None
    if args.dataset in ("auto", "nab"):
        dataset = load_nab_subset(Path(args.nab_dir))
        if dataset is None and args.dataset == "nab":
            print(
                f"ERROR: NAB data not found in {args.nab_dir}. "
                "Run: python -m app.ml.datasets download --source nab",
                file=sys.stderr,
            )
            return 1

    if dataset is None:
        dataset = generate_synthetic_benchmark()

    baseline = RobustZScoreDetector()
    detectors = [
        IsolationForestDetector(),
        LSTMAutoencoderDetector(epochs=12),
    ]
    if not args.skip_prophet:
        detectors.append(ProphetResidualDetector())

    print(
        f"Dataset: {dataset.dataset_name} "
        f"(is_synthetic={dataset.is_synthetic}, series={len(dataset.series)})"
    )
    print(f"Prophet available: {is_prophet_available()}")
    print("Running anomaly detector benchmark (unsupervised, CPU-only)...\n")

    report = run_benchmark(
        dataset=dataset,
        detectors=detectors,
        baseline=baseline,
        mlflow_tracking_dir=Path(args.mlruns_dir),
        log_to_mlflow=not args.no_mlflow,
    )

    print(report.to_markdown_table())
    if report.mlflow_tracking_uri:
        print(
            f"\nMLflow logged experiment '{report.mlflow_experiment}' "
            f"to {report.mlflow_tracking_uri}"
        )

    print("\nTraining IncidentClassifier (TF-IDF + LogisticRegression) on bootstrap fixture...")
    classifier = IncidentClassifier()
    clf_metrics = classifier.fit()
    print(
        f"  samples={int(clf_metrics['sample_count'])} "
        f"is_fixture={bool(clf_metrics['is_fixture_dataset'])} "
        f"severity_3fold_cv={clf_metrics['severity_cv_accuracy']:.4f} "
        f"category_3fold_cv={clf_metrics['category_cv_accuracy']:.4f}"
    )
    if args.save_classifier:
        out_path = classifier.save(args.save_classifier)
        print(f"  saved classifier to {out_path}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
