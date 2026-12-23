"""Severity and category incident classifier (TF-IDF + LogReg with deterministic fallback)."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import joblib
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import cross_val_score
from sklearn.pipeline import Pipeline

from app.schemas.contracts import Severity

# Clearly labelled bootstrap fixture dataset strictly for baseline ML training & unit tests.
# It is NOT real historical production incident telemetry.
FIXTURE_INCIDENT_DATASET: list[tuple[str, Severity, str]] = [
    # OOM / memory leak
    ("OOMKilled exit code 137 container checkout memory limit exceeded", "critical", "oom"),
    ("Heap out of memory error in catalog service rss climbed to 98%", "critical", "oom"),
    ("MemoryLeak alert firing on payment pod monotonic rss growth", "high", "oom"),
    ("Container restart due to memory exhaustion and GC thrashing", "high", "oom"),
    ("Gradual memory usage drift approaching 85% limit on checkout", "medium", "oom"),
    ("Memory allocation spike after caching change in catalog", "high", "oom"),
    ("JavaScript heap limit allocation failed process crashed", "critical", "oom"),
    ("Elevated rss bytes over two hours without reclaiming heap", "medium", "oom"),
    # Latency / timeout
    ("checkout p95 latency jumped to 2400ms upstream timeout to payment", "high", "latency"),
    ("gateway 504 deadline exceeded waiting on checkout response", "critical", "latency"),
    ("HighLatencyP95 alert on payment service slow response times", "high", "latency"),
    ("Request latency elevated above 900ms SLO on browse endpoint", "medium", "latency"),
    ("payment client timeout after 3000ms retry storm detected", "high", "latency"),
    ("Minor tail latency bump p95 slightly over 350ms", "low", "latency"),
    ("Slow API responses causing queue buildup at gateway", "high", "latency"),
    ("Latency regression on checkout endpoint after peak traffic", "medium", "latency"),
    # Errors / availability
    ("checkout HTTP 500 error rate spiked to 22% total outage", "critical", "errors"),
    ("ServiceDown alert gateway health check failing 100%", "critical", "availability"),
    ("payment pod unreachable connection refused on port 8103", "critical", "availability"),
    ("HighErrorRate 502 bad gateway errors exceeding 5%", "high", "errors"),
    ("Unhandled exception causing intermittent 500 responses", "medium", "errors"),
    ("Health readiness probe failed on two catalog replicas", "high", "availability"),
    ("Elevated 4xx client validation warnings observed", "low", "errors"),
    ("Notice: synthetic smoke test alert succeeded", "info", "availability"),
    # CPU saturation
    ("HighCPU alert checkout utilization pegged at 98% throttling", "high", "cpu"),
    ("CPU saturation on gateway event loop lag blocking requests", "critical", "cpu"),
    ("Runaway busy loop consuming all CPU cores in catalog", "high", "cpu"),
    ("Elevated CPU load 78% during expected batch window", "medium", "cpu"),
    ("CPU usage slightly above normal baseline at 62%", "low", "cpu"),
    ("Compute throttling causing delayed response scheduling", "high", "cpu"),
    ("Thread pool starvation with CPU pinned at 95%", "critical", "cpu"),
    ("Periodic CPU burst during report serialization job", "low", "cpu"),
    # Database slowdown / locks
    ("connection_pool_exhausted acquire timeout in payment database", "critical", "database"),
    ("slow query detected holding lock wait timeout exceeded", "high", "database"),
    ("Database deadlock found on orders table writes stalling", "high", "database"),
    ("Unindexed SQL scan spiked DB read latency above 2 seconds", "high", "database"),
    ("Database replica lag increasing slowly past 15 seconds", "medium", "database"),
    ("Transient DB connection reset recovered automatically", "low", "database"),
    ("Transaction pool saturation causing payment write failures", "critical", "database"),
    ("Query timeout on catalog inventory lookup", "high", "database"),
    # Bad deploy / regression
    ("Error rate jumped immediately after checkout deploy rev-bad-204", "critical", "deploy"),
    ("Regression introduced by commitSha rollout rollback recommended", "high", "deploy"),
    ("New Drain3 log template appeared after payment deployment", "medium", "deploy"),
    ("Canary deployment failed smoke check reverted previousSha", "medium", "deploy"),
    ("Config rollout broke upstream endpoint URL on gateway", "critical", "deploy"),
    ("Deployment completed cleanly info notification", "info", "deploy"),
    ("Release candidate triggered minor latency bump after deploy", "low", "deploy"),
    ("Bad deploy timeout configuration caused checkout 504 cascade", "high", "deploy"),
]


@dataclass(frozen=True)
class ClassificationResult:
    """Predicted incident severity and category with explicit fallback indicator."""

    severity: Severity
    category: str
    severity_confidence: float
    category_confidence: float
    used_fallback: bool
    reason: str


def rule_based_classify(text: str) -> ClassificationResult:
    """Deterministic keyword fallback when ML model is absent or low confidence."""
    lower = text.lower()

    if any(k in lower for k in ("oom", "oomkilled", "exit code 137", "memory", "heap", "rss")):
        category = "oom"
    elif any(k in lower for k in ("servicedown", "unreachable", "connection refused", "readiness")):
        category = "availability"
    elif any(
        k in lower
        for k in ("database", "slow query", "deadlock", "lock wait", "connection_pool", "sql")
    ):
        category = "database"
    elif any(k in lower for k in ("deploy", "rollback", "commitsha", "canary", "rollout")):
        category = "deploy"
    elif any(k in lower for k in ("highcpu", "cpu", "throttl", "busy loop", "starvation")):
        category = "cpu"
    elif any(k in lower for k in ("timeout", "latency", "deadline", "504", "slow")):
        category = "latency"
    elif any(k in lower for k in ("500", "502", "error", "exception", "crash")):
        category = "errors"
    else:
        category = "unknown"

    severity: Severity
    if any(
        k in lower
        for k in ("critical", "outage", "oomkilled", "exit code 137", "servicedown", "100%")
    ):
        severity = "critical"
    elif any(
        k in lower for k in ("high", "spike", "exhausted", "deadlock", "throttl", "504", "502")
    ):
        severity = "high"
    elif any(k in lower for k in ("medium", "elevated", "drift", "intermittent", "lag")):
        severity = "medium"
    elif any(k in lower for k in ("info", "notice", "completed cleanly", "smoke test")):
        severity = "info"
    else:
        severity = "low"

    return ClassificationResult(
        severity=severity,
        category=category,
        severity_confidence=0.5,
        category_confidence=0.5,
        used_fallback=True,
        reason="deterministic_rules_fallback",
    )


def _build_pipeline() -> Pipeline:
    return Pipeline(
        [
            (
                "tfidf",
                TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True, lowercase=True, min_df=1),
            ),
            ("clf", LogisticRegression(max_iter=1000, C=4.0, random_state=42)),
        ]
    )


class IncidentClassifier:
    """Dual TF-IDF + LogisticRegression classifier for incident severity and category."""

    def __init__(self, *, confidence_threshold: float = 0.45) -> None:
        self.confidence_threshold = confidence_threshold
        self._severity_pipe: Pipeline | None = None
        self._category_pipe: Pipeline | None = None
        self.is_fixture_trained: bool = False

    @property
    def is_trained(self) -> bool:
        return self._severity_pipe is not None and self._category_pipe is not None

    def fit(
        self,
        samples: list[tuple[str, Severity, str]] | None = None,
    ) -> dict[str, float]:
        """Fit severity and category pipelines; returns honest 3-fold CV accuracy metrics."""
        if samples is None:
            data = FIXTURE_INCIDENT_DATASET
            self.is_fixture_trained = True
        else:
            data = samples
            self.is_fixture_trained = False

        if len(data) < 6:
            raise ValueError("Need at least 6 labeled samples to train IncidentClassifier")

        texts = [t for t, _, _ in data]
        severities = [s for _, s, _ in data]
        categories = [c for _, _, c in data]

        sev_pipe = _build_pipeline()
        cat_pipe = _build_pipeline()

        sev_cv_folds = min(3, min(severities.count(label) for label in set(severities)))
        cat_cv_folds = min(3, min(categories.count(label) for label in set(categories)))

        sev_cv = (
            float(cross_val_score(sev_pipe, texts, severities, cv=sev_cv_folds).mean())
            if sev_cv_folds >= 2
            else 0.0
        )
        cat_cv = (
            float(cross_val_score(cat_pipe, texts, categories, cv=cat_cv_folds).mean())
            if cat_cv_folds >= 2
            else 0.0
        )

        sev_pipe.fit(texts, severities)
        cat_pipe.fit(texts, categories)
        self._severity_pipe = sev_pipe
        self._category_pipe = cat_pipe

        return {
            "sample_count": float(len(data)),
            "is_fixture_dataset": float(1.0 if self.is_fixture_trained else 0.0),
            "severity_cv_accuracy": round(sev_cv, 4),
            "category_cv_accuracy": round(cat_cv, 4),
        }

    def predict(self, text: str) -> ClassificationResult:
        """Classify text, falling back cleanly to deterministic rules on low confidence."""
        if not self.is_trained or self._severity_pipe is None or self._category_pipe is None:
            return rule_based_classify(text)

        cleaned = text.strip()
        if not cleaned:
            return rule_based_classify(text)

        sev_probs = self._severity_pipe.predict_proba([cleaned])[0]
        sev_classes = self._severity_pipe.classes_
        sev_idx = int(sev_probs.argmax())
        sev_pred = str(sev_classes[sev_idx])
        sev_conf = float(sev_probs[sev_idx])

        cat_probs = self._category_pipe.predict_proba([cleaned])[0]
        cat_classes = self._category_pipe.classes_
        cat_idx = int(cat_probs.argmax())
        cat_pred = str(cat_classes[cat_idx])
        cat_conf = float(cat_probs[cat_idx])

        if sev_conf < self.confidence_threshold or cat_conf < self.confidence_threshold:
            fallback = rule_based_classify(cleaned)
            return ClassificationResult(
                severity=fallback.severity,
                category=fallback.category,
                severity_confidence=round(sev_conf, 4),
                category_confidence=round(cat_conf, 4),
                used_fallback=True,
                reason=(
                    f"low_confidence (sev={sev_conf:.2f}, cat={cat_conf:.2f} "
                    f"< {self.confidence_threshold:.2f})"
                ),
            )

        return ClassificationResult(
            severity=sev_pred,  # type: ignore[arg-type]
            category=cat_pred,
            severity_confidence=round(sev_conf, 4),
            category_confidence=round(cat_conf, 4),
            used_fallback=False,
            reason="tfidf_logreg_model",
        )

    def save(self, path: str | Path) -> Path:
        if not self.is_trained:
            raise RuntimeError("Cannot save an untrained IncidentClassifier")
        target = Path(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        joblib.dump(
            {
                "confidence_threshold": self.confidence_threshold,
                "is_fixture_trained": self.is_fixture_trained,
                "severity_pipe": self._severity_pipe,
                "category_pipe": self._category_pipe,
            },
            target,
        )
        return target

    @classmethod
    def load(cls, path: str | Path) -> IncidentClassifier:
        payload = joblib.load(Path(path))
        clf = cls(confidence_threshold=float(payload["confidence_threshold"]))
        clf.is_fixture_trained = bool(payload.get("is_fixture_trained", False))
        clf._severity_pipe = payload["severity_pipe"]
        clf._category_pipe = payload["category_pipe"]
        return clf
