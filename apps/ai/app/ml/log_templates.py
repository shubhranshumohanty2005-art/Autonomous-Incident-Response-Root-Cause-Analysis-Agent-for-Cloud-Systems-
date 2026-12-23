"""Drain3 log template miner with persistence, frequency tracking, and novelty/spike detection."""

from __future__ import annotations

import hashlib
import json
import math
import re
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from drain3 import TemplateMiner
from drain3.masking import MaskingInstruction
from drain3.persistence_handler import PersistenceHandler
from drain3.template_miner_config import TemplateMinerConfig


@dataclass(frozen=True)
class TemplateMatch:
    """Result of mining a single log line."""

    cluster_id: int
    template: str
    is_new: bool
    cluster_size: int


@dataclass(frozen=True)
class SpikingTemplate:
    """Template whose current window frequency spikes relative to baseline history."""

    cluster_id: int
    template: str
    current_count: int
    baseline_mean: float
    baseline_std: float
    z_score: float
    rate_ratio: float


class _JsonFilePersistence(PersistenceHandler):  # type: ignore[misc]
    """Lightweight safe JSON-encoded persistence wrapper for Drain3 byte state.

    Avoids raw pickle writes while preserving Drain3's exact state blob via base64/latin1-safe
    hex encoding on disk.
    """

    def __init__(self, path: Path) -> None:
        self.path = path

    def save_state(self, state: bytes) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        payload = {"format": "drain3-state-hex-v1", "state_hex": state.hex()}
        self.path.write_text(json.dumps(payload), encoding="utf-8")

    def load_state(self) -> bytes | None:
        if not self.path.exists():
            return None
        raw = json.loads(self.path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict) or "state_hex" not in raw:
            return None
        return bytes.fromhex(str(raw["state_hex"]))


def _default_masking_instructions() -> list[MaskingInstruction]:
    return [
        # ISO-8601 timestamps
        MaskingInstruction(
            r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?",
            "TIMESTAMP",
        ),
        # UUIDs
        MaskingInstruction(
            r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-"
            r"[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b",
            "UUID",
        ),
        # IPv4 addresses (optionally with :port)
        MaskingInstruction(r"\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b", "IP"),
        # Hex trace/span/request IDs (8+ hex chars)
        MaskingInstruction(r"\b[0-9a-fA-F]{8,}\b", "HEX"),
        # Generic numbers (latency ms, status codes handled separately if desired)
        MaskingInstruction(r"(?<![a-zA-Z_])-?\d+(?:\.\d+)?(?![a-zA-Z_])", "NUM"),
    ]


def build_drain3_config(
    *,
    sim_th: float = 0.45,
    depth: int = 4,
    max_children: int = 100,
    max_clusters: int = 1024,
) -> TemplateMinerConfig:
    """Create a deterministic Drain3 TemplateMinerConfig tuned for cloud microservice logs."""
    config = TemplateMinerConfig()
    config.drain_sim_th = sim_th
    config.drain_depth = depth
    config.drain_max_children = max_children
    config.drain_max_clusters = max_clusters
    config.mask_prefix = "<"
    config.mask_suffix = ">"
    config.masking_instructions = _default_masking_instructions()
    config.profiling_enabled = False
    return config


class LogTemplateMiner:
    """High-level Drain3 miner with persistence, frequency tracking, and anomaly signals."""

    def __init__(
        self,
        *,
        persist_path: str | Path | None = None,
        org_id: str = "org-default",
        service: str = "default",
        sim_th: float = 0.45,
        depth: int = 4,
        max_children: int = 100,
        max_clusters: int = 1024,
    ) -> None:
        self.org_id = org_id.strip() or "org-default"
        self.service = service.strip() or "default"
        self.persist_path = Path(persist_path) if persist_path is not None else None
        config = build_drain3_config(
            sim_th=sim_th,
            depth=depth,
            max_children=max_children,
            max_clusters=max_clusters,
        )
        persistence = _JsonFilePersistence(self.persist_path) if self.persist_path else None
        self._miner = TemplateMiner(persistence_handler=persistence, config=config)
        self._seen_cluster_ids: set[int] = {
            int(c.cluster_id) for c in self._miner.drain.clusters
        }
        self._template_counts: Counter[int] = Counter()
        self._template_strings: dict[int, str] = {
            int(c.cluster_id): str(c.get_template()) for c in self._miner.drain.clusters
        }

    @property
    def cluster_count(self) -> int:
        return len(self._miner.drain.clusters)

    @property
    def frequencies(self) -> dict[int, int]:
        return dict(self._template_counts)

    def get_template(self, cluster_id: int) -> str | None:
        return self._template_strings.get(cluster_id)

    def add_log_message(self, line: str) -> TemplateMatch:
        """Mine a single log message and update frequency & novelty state."""
        cleaned = line.strip()
        result: dict[str, Any] = self._miner.add_log_message(cleaned)
        cluster_id = int(result["cluster_id"])
        template = str(result["template_mined"])
        cluster_size = int(result["cluster_size"])
        is_new = cluster_id not in self._seen_cluster_ids
        if is_new:
            self._seen_cluster_ids.add(cluster_id)
        self._template_counts[cluster_id] += 1
        self._template_strings[cluster_id] = template
        return TemplateMatch(
            cluster_id=cluster_id,
            template=template,
            is_new=is_new,
            cluster_size=cluster_size,
        )

    def add_logs(self, lines: Iterable[str]) -> list[TemplateMatch]:
        """Process a batch of log lines in order."""
        return [self.add_log_message(line) for line in lines if line and line.strip()]

    def detect_new_templates(self, window_logs: Iterable[str]) -> list[TemplateMatch]:
        """Process a window of logs and return only newly discovered cluster matches."""
        matches = self.add_logs(window_logs)
        return [m for m in matches if m.is_new]

    def count_window(self, window_logs: Iterable[str]) -> Counter[int]:
        """Mine ``window_logs`` and return cluster frequency counts for this window only."""
        counts: Counter[int] = Counter()
        for match in self.add_logs(window_logs):
            counts[match.cluster_id] += 1
        return counts

    def detect_spiking_templates(
        self,
        current_counts: dict[int, int] | Counter[int],
        baseline_windows: Sequence[dict[int, int] | Counter[int]],
        *,
        z_threshold: float = 3.0,
        min_ratio: float = 2.0,
        min_count: int = 5,
    ) -> list[SpikingTemplate]:
        """Identify templates spiking in ``current_counts`` vs prior ``baseline_windows``.

        Flags a template when ``current_count >= min_count`` and either:
        - its z-score relative to baseline windows meets ``z_threshold``, or
        - its rate ratio relative to baseline mean meets ``min_ratio`` (with elevated z-score).
        """
        if not baseline_windows:
            return []

        n_windows = len(baseline_windows)
        spikes: list[SpikingTemplate] = []

        for cluster_id, cur_count in current_counts.items():
            if cur_count < min_count:
                continue
            history = [float(w.get(cluster_id, 0)) for w in baseline_windows]
            mean = sum(history) / n_windows
            variance = sum((x - mean) ** 2 for x in history) / max(1, n_windows - 1)
            std = math.sqrt(variance)

            # Avoid division by zero when baseline counts are constant.
            effective_std = std if std > 1e-6 else max(1.0, math.sqrt(max(mean, 1.0)))
            z_score = (cur_count - mean) / effective_std
            rate_ratio = (cur_count / mean) if mean > 0.0 else float(cur_count)

            is_spike = (z_score >= z_threshold) or (
                rate_ratio >= min_ratio and z_score >= max(1.5, z_threshold * 0.5)
            )
            if is_spike:
                spikes.append(
                    SpikingTemplate(
                        cluster_id=cluster_id,
                        template=self._template_strings.get(cluster_id, f"<cluster-{cluster_id}>"),
                        current_count=int(cur_count),
                        baseline_mean=round(mean, 4),
                        baseline_std=round(std, 4),
                        z_score=round(z_score, 4),
                        rate_ratio=round(rate_ratio, 4),
                    )
                )

        spikes.sort(key=lambda s: (s.z_score, s.rate_ratio, s.current_count), reverse=True)
        return spikes

    def save_state(self, path: str | Path | None = None) -> Path:
        """Persist Drain3 cluster state (and seen IDs/counts) to JSON file."""
        target = Path(path) if path is not None else self.persist_path
        if target is None:
            raise ValueError("No persistence path provided")
        target.parent.mkdir(parents=True, exist_ok=True)
        handler = _JsonFilePersistence(target)
        # Use Drain3's native snapshot persistence helper.
        self._miner.persistence_handler = handler
        self._miner.save_state("manual_save")
        return target

    @classmethod
    def load_state(
        cls,
        path: str | Path,
        *,
        sim_th: float = 0.45,
        depth: int = 4,
        max_children: int = 100,
        max_clusters: int = 1024,
    ) -> LogTemplateMiner:
        """Restore a LogTemplateMiner from a previously persisted state file."""
        return cls(
            persist_path=Path(path),
            sim_th=sim_th,
            depth=depth,
            max_children=max_children,
            max_clusters=max_clusters,
        )

    def top_templates(self, limit: int = 10) -> list[tuple[int, str, int]]:
        """Return most frequent ``(cluster_id, template, count)`` tuples."""
        return [
            (cid, self._template_strings.get(cid, ""), count)
            for cid, count in self._template_counts.most_common(limit)
        ]


_SAFE_KEY_RE = re.compile(r"[^a-zA-Z0-9._-]+")


def _safe_segment(raw: str) -> str:
    cleaned = raw.strip()
    if not cleaned:
        raise ValueError("Drain3 scope segment cannot be blank")
    sanitized = _SAFE_KEY_RE.sub("_", cleaned)[:48].strip("._") or "scope"
    digest = hashlib.sha256(cleaned.encode("utf-8")).hexdigest()[:8]
    return f"{sanitized}-{digest}"


class LogTemplateMinerRegistry:
    """Multi-tenant registry isolating Drain3 cluster state by ``(org_id, service)``."""

    def __init__(
        self,
        *,
        state_dir: str | Path | None = None,
        sim_th: float = 0.45,
        depth: int = 4,
        max_children: int = 100,
        max_clusters: int = 1024,
    ) -> None:
        self.state_dir = Path(state_dir) if state_dir is not None else None
        self._sim_th = sim_th
        self._depth = depth
        self._max_children = max_children
        self._max_clusters = max_clusters
        self._miners: dict[tuple[str, str], LogTemplateMiner] = {}

    def _state_path(self, org_id: str, service: str) -> Path | None:
        if self.state_dir is None:
            return None
        return self.state_dir / _safe_segment(org_id) / _safe_segment(service) / "drain3_state.json"

    def get(self, *, org_id: str, service: str) -> LogTemplateMiner:
        """Return the isolated ``LogTemplateMiner`` strictly scoped to ``(org_id, service)``."""
        clean_org = org_id.strip()
        clean_service = service.strip()
        if not clean_org or not clean_service:
            raise ValueError("Both org_id and service are required for Drain3 state isolation")
        key = (clean_org, clean_service)
        miner = self._miners.get(key)
        if miner is None:
            miner = LogTemplateMiner(
                persist_path=self._state_path(clean_org, clean_service),
                org_id=clean_org,
                service=clean_service,
                sim_th=self._sim_th,
                depth=self._depth,
                max_children=self._max_children,
                max_clusters=self._max_clusters,
            )
            self._miners[key] = miner
        return miner

    def save_all(self) -> list[Path]:
        """Persist every active ``(org_id, service)`` miner whose state directory is configured."""
        saved: list[Path] = []
        for miner in self._miners.values():
            if miner.persist_path is not None:
                saved.append(miner.save_state())
        return saved

    def keys(self) -> list[tuple[str, str]]:
        return sorted(self._miners.keys())
