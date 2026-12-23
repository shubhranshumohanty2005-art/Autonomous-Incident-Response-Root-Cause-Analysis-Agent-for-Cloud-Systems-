"""Dataset downloader (NAB, LogHub, danluu links) & clearly labelled synthetic test fixture."""

from __future__ import annotations

import argparse
import csv
import json
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import numpy as np


@dataclass(frozen=True)
class DatasetRegistryEntry:
    """Metadata describing an external public dataset or link collection."""

    key: str
    name: str
    license: str
    source_url: str
    files: dict[str, str]
    notes: str


DATASET_REGISTRY: dict[str, DatasetRegistryEntry] = {
    "nab": DatasetRegistryEntry(
        key="nab",
        name="Numenta Anomaly Benchmark (NAB)",
        license="AGPL-3.0",
        source_url="https://github.com/numenta/NAB",
        files={
            "labels/combined_windows.json": (
                "https://raw.githubusercontent.com/numenta/NAB/master/labels/combined_windows.json"
            ),
            "data/realKnownCause/ec2_request_latency_system_failure.csv": (
                "https://raw.githubusercontent.com/numenta/NAB/master/data/realKnownCause/"
                "ec2_request_latency_system_failure.csv"
            ),
            "data/realKnownCause/cpu_utilization_asg_misconfiguration.csv": (
                "https://raw.githubusercontent.com/numenta/NAB/master/data/realKnownCause/"
                "cpu_utilization_asg_misconfiguration.csv"
            ),
            "data/realKnownCause/machine_temperature_system_failure.csv": (
                "https://raw.githubusercontent.com/numenta/NAB/master/data/realKnownCause/"
                "machine_temperature_system_failure.csv"
            ),
            "data/realAWSCloudwatch/ec2_cpu_utilization_5f5533.csv": (
                "https://raw.githubusercontent.com/numenta/NAB/master/data/realAWSCloudwatch/"
                "ec2_cpu_utilization_5f5533.csv"
            ),
            "data/realAWSCloudwatch/ec2_cpu_utilization_fe7f93.csv": (
                "https://raw.githubusercontent.com/numenta/NAB/master/data/realAWSCloudwatch/"
                "ec2_cpu_utilization_fe7f93.csv"
            ),
            "data/realKnownCause/ambient_temperature_system_failure.csv": (
                "https://raw.githubusercontent.com/numenta/NAB/master/data/realKnownCause/"
                "ambient_temperature_system_failure.csv"
            ),
        },
        notes="Curated realKnownCause + realAWSCloudwatch subset. Raw files saved to data/raw/nab "
        "(gitignored). Respect AGPL-3.0 attribution when redistributing.",
    ),
    "loghub": DatasetRegistryEntry(
        key="loghub",
        name="LogHub 2k Sample Logs (logpai/loghub)",
        license="MIT (research datasets; see upstream README)",
        source_url="https://github.com/logpai/loghub",
        files={
            "HDFS_2k.log": (
                "https://raw.githubusercontent.com/logpai/loghub/master/HDFS/HDFS_2k.log"
            ),
            "BGL_2k.log": ("https://raw.githubusercontent.com/logpai/loghub/master/BGL/BGL_2k.log"),
            "OpenStack_2k.log": (
                "https://raw.githubusercontent.com/logpai/loghub/master/OpenStack/OpenStack_2k.log"
            ),
        },
        notes="Small 2,000-line sample logs for Drain3 template mining validation.",
    ),
    "postmortems": DatasetRegistryEntry(
        key="postmortems",
        name="danluu/post-mortems Curated Links",
        license="Community-curated link index (individual reports retain author copyrights)",
        source_url="https://github.com/danluu/post-mortems",
        files={},
        notes="Link-only reference; OpsPilot does NOT download or copy third-party postmortem "
        "prose into git. See knowledge/postmortems/external-postmortems-index.md.",
    ),
}


@dataclass(frozen=True)
class BenchmarkSeries:
    """Single labeled time series for anomaly detector evaluation."""

    name: str
    timestamps: list[datetime]
    values: list[float]
    labels: list[int]
    anomaly_windows: list[tuple[int, int]]
    regime: str


@dataclass(frozen=True)
class SyntheticDataset:
    """Container explicitly marking dataset provenance (real vs synthetic)."""

    dataset_name: str
    is_synthetic: bool
    series: list[BenchmarkSeries]


def list_datasets() -> list[DatasetRegistryEntry]:
    return list(DATASET_REGISTRY.values())


def download_dataset(
    source: str,
    *,
    output_root: Path = Path("data/raw"),
    timeout_seconds: float = 30.0,
) -> list[Path]:
    """Download an external dataset subset into gitignored ``output_root/<source>/``."""
    if source not in DATASET_REGISTRY:
        raise ValueError(f"Unknown dataset '{source}'. Choose from: {sorted(DATASET_REGISTRY)}")
    entry = DATASET_REGISTRY[source]
    target_dir = output_root / source
    target_dir.mkdir(parents=True, exist_ok=True)
    downloaded: list[Path] = []

    if not entry.files:
        manifest_path = target_dir / "LINKS.json"
        manifest_path.write_text(
            json.dumps(
                {
                    "name": entry.name,
                    "source_url": entry.source_url,
                    "license": entry.license,
                    "notes": entry.notes,
                },
                indent=2,
            ),
            encoding="utf-8",
        )
        return [manifest_path]

    with httpx.Client(timeout=timeout_seconds, follow_redirects=True) as client:
        for rel_path, url in entry.files.items():
            dest = target_dir / rel_path
            dest.parent.mkdir(parents=True, exist_ok=True)
            response = client.get(url)
            response.raise_for_status()
            dest.write_bytes(response.content)
            downloaded.append(dest)

    return downloaded


def _windows_to_labels(length: int, windows: list[tuple[int, int]]) -> list[int]:
    labels = [0] * length
    for start, end in windows:
        for i in range(max(0, start), min(length, end + 1)):
            labels[i] = 1
    return labels


def generate_synthetic_benchmark(
    *,
    seed: int = 42,
    length: int = 360,
) -> SyntheticDataset:
    """Generate a deterministic SYNTHETIC multi-regime benchmark ONLY for offline unit tests.

    Clearly flagged ``is_synthetic=True``. Never presented as real NAB production telemetry.
    """
    if length < 60:
        raise ValueError("length must be >= 60")

    def _span(start_frac: float, end_frac: float) -> tuple[int, int]:
        s = max(1, min(length - 2, int(round(length * start_frac))))
        e = max(s, min(length - 1, int(round(length * end_frac))))
        return s, e

    rng = np.random.default_rng(seed)
    t0 = datetime(2026, 1, 1, tzinfo=UTC)
    timestamps = [t0 + timedelta(minutes=5 * i) for i in range(length)]
    t = np.arange(length, dtype=float)

    series_list: list[BenchmarkSeries] = []

    # 1. Point spikes on steady traffic
    s1 = 120.0 + 4.0 * np.sin(2.0 * np.pi * t / 48.0) + rng.normal(0.0, 2.5, size=length)
    w1 = [_span(0.39, 0.40), _span(0.71, 0.72)]
    for start, end in w1:
        s1[start : end + 1] += rng.uniform(35.0, 55.0, size=end - start + 1)
    series_list.append(
        BenchmarkSeries(
            name="synthetic_latency_point_spikes",
            timestamps=timestamps,
            values=[float(v) for v in s1],
            labels=_windows_to_labels(length, w1),
            anomaly_windows=w1,
            regime="point_spikes",
        )
    )

    # 2. Sustained level shift (bad deploy latency regression)
    s2 = 180.0 + 6.0 * np.sin(2.0 * np.pi * t / 72.0) + rng.normal(0.0, 4.0, size=length)
    w2 = [_span(0.58, 0.68)]
    s2[w2[0][0] : w2[0][1] + 1] += 48.0
    series_list.append(
        BenchmarkSeries(
            name="synthetic_deploy_level_shift",
            timestamps=timestamps,
            values=[float(v) for v in s2],
            labels=_windows_to_labels(length, w2),
            anomaly_windows=w2,
            regime="level_shift",
        )
    )

    # 3. Gradual memory drift / leak ramp
    s3 = 42.0 + rng.normal(0.0, 1.0, size=length)
    w3 = [_span(0.61, 0.79)]
    ramp_len = w3[0][1] - w3[0][0] + 1
    ramp = np.linspace(0.0, 38.0, ramp_len)
    s3[w3[0][0] : w3[0][1] + 1] += ramp
    series_list.append(
        BenchmarkSeries(
            name="synthetic_memory_drift_leak",
            timestamps=timestamps,
            values=[float(v) for v in s3],
            labels=_windows_to_labels(length, w3),
            anomaly_windows=w3,
            regime="gradual_drift",
        )
    )

    # 4. Strong periodic seasonality with contextual dip/spike anomaly
    s4 = (
        50.0
        + 18.0 * np.sin(2.0 * np.pi * t / 48.0)
        + 6.0 * np.cos(4.0 * np.pi * t / 48.0)
        + rng.normal(0.0, 1.8, size=length)
    )
    w4 = [_span(0.49, 0.51), _span(0.83, 0.86)]
    s4[w4[0][0] : w4[0][1] + 1] += 28.0
    s4[w4[1][0] : w4[1][1] + 1] -= 26.0
    series_list.append(
        BenchmarkSeries(
            name="synthetic_seasonal_cpu_contextual",
            timestamps=timestamps,
            values=[float(v) for v in s4],
            labels=_windows_to_labels(length, w4),
            anomaly_windows=w4,
            regime="seasonal_contextual",
        )
    )

    # 5. Clean noisy baseline (controls false positive rate)
    s5 = 65.0 + 3.0 * np.sin(2.0 * np.pi * t / 60.0) + rng.normal(0.0, 2.0, size=length)
    series_list.append(
        BenchmarkSeries(
            name="synthetic_healthy_control",
            timestamps=timestamps,
            values=[float(v) for v in s5],
            labels=[0] * length,
            anomaly_windows=[],
            regime="healthy_control",
        )
    )

    return SyntheticDataset(
        dataset_name="synthetic-multi-regime-v1",
        is_synthetic=True,
        series=series_list,
    )


def load_nab_subset(nab_dir: Path) -> SyntheticDataset | None:
    """Load downloaded NAB CSVs and official combined_windows.json if present on disk."""
    windows_path = nab_dir / "labels" / "combined_windows.json"
    if not windows_path.exists():
        return None
    raw_windows: dict[str, list[list[str]]] = json.loads(
        windows_path.read_text(encoding="utf-8")
    )
    loaded: list[BenchmarkSeries] = []
    for rel_key, window_strs in raw_windows.items():
        csv_path = nab_dir / "data" / rel_key
        if not csv_path.exists():
            continue
        timestamps: list[datetime] = []
        values: list[float] = []
        with csv_path.open("r", encoding="utf-8", newline="") as handle:
            reader = csv.DictReader(handle)
            for row in reader:
                ts_raw = row["timestamp"].replace(" ", "T")
                ts = datetime.fromisoformat(ts_raw).replace(tzinfo=UTC)
                timestamps.append(ts)
                values.append(float(row["value"]))
        if len(values) < 20:
            continue
        parsed_windows: list[tuple[int, int]] = []
        for start_s, end_s in window_strs:
            w_start = datetime.fromisoformat(start_s.replace(" ", "T")).replace(tzinfo=UTC)
            w_end = datetime.fromisoformat(end_s.replace(" ", "T")).replace(tzinfo=UTC)
            indices = [i for i, ts in enumerate(timestamps) if w_start <= ts <= w_end]
            if indices:
                parsed_windows.append((indices[0], indices[-1]))
        loaded.append(
            BenchmarkSeries(
                name=rel_key.replace("/", "__").removesuffix(".csv"),
                timestamps=timestamps,
                values=values,
                labels=_windows_to_labels(len(values), parsed_windows),
                anomaly_windows=parsed_windows,
                regime="nab_real",
            )
        )
    if not loaded:
        return None
    return SyntheticDataset(dataset_name="nab-real-subset", is_synthetic=False, series=loaded)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="OpsPilot public ML dataset helper")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("list", help="List registered datasets and licenses")

    dl = sub.add_parser("download", help="Download dataset subset into gitignored data/raw/")
    dl.add_argument(
        "--source",
        choices=[*sorted(DATASET_REGISTRY.keys()), "all"],
        required=True,
    )
    dl.add_argument("--output-root", default="data/raw")

    args = parser.parse_args(argv)
    if args.command == "list":
        for entry in list_datasets():
            print(f"{entry.key}: {entry.name} [{entry.license}] -> {entry.source_url}")
        return 0

    sources = sorted(DATASET_REGISTRY.keys()) if args.source == "all" else [args.source]
    out_root = Path(args.output_root)
    for src in sources:
        files = download_dataset(src, output_root=out_root)
        print(f"Downloaded {len(files)} file(s) for '{src}' into {out_root / src}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
