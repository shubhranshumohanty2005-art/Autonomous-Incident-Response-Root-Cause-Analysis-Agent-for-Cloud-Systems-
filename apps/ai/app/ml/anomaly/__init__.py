"""Anomaly detectors and standardized MLflow benchmark harness."""

from .baseline import RobustZScoreDetector
from .benchmark import BenchmarkReport, DetectorMetrics, evaluate_detector, run_benchmark
from .isolation_forest import IsolationForestDetector
from .lstm_autoencoder import LSTMAutoencoderDetector
from .prophet_detector import ProphetResidualDetector, is_prophet_available
from .types import AnomalyDetector, DetectionOutput

__all__ = [
    "AnomalyDetector",
    "BenchmarkReport",
    "DetectionOutput",
    "DetectorMetrics",
    "IsolationForestDetector",
    "LSTMAutoencoderDetector",
    "ProphetResidualDetector",
    "RobustZScoreDetector",
    "evaluate_detector",
    "is_prophet_available",
    "run_benchmark",
]
