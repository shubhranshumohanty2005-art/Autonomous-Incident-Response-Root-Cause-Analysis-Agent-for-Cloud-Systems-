"""OpsPilot classical and neural ML modules (CPU-friendly)."""

from .classifier import ClassificationResult, IncidentClassifier, rule_based_classify
from .datasets import (
    DatasetRegistryEntry,
    SyntheticDataset,
    download_dataset,
    generate_synthetic_benchmark,
    list_datasets,
)
from .forecast import CapacityForecaster, ForecastPoint, ForecastResult, ThresholdBreachWarning
from .log_templates import (
    LogTemplateMiner,
    SpikingTemplate,
    TemplateMatch,
)

__all__ = [
    "CapacityForecaster",
    "ClassificationResult",
    "DatasetRegistryEntry",
    "ForecastPoint",
    "ForecastResult",
    "IncidentClassifier",
    "LogTemplateMiner",
    "SpikingTemplate",
    "SyntheticDataset",
    "TemplateMatch",
    "ThresholdBreachWarning",
    "download_dataset",
    "generate_synthetic_benchmark",
    "list_datasets",
    "rule_based_classify",
]
