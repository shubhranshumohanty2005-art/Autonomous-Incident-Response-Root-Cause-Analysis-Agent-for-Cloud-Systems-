"""Tests for Drain3 log template mining, persistence, novelty, and spike detection."""

from pathlib import Path

from app.ml.log_templates import LogTemplateMiner


def test_drain3_templating_and_masking() -> None:
    miner = LogTemplateMiner()
    m1 = miner.add_log_message(
        "2026-01-01T10:00:01Z ERROR checkout payment timeout after 3000 ms for ip 10.0.1.12"
    )
    m2 = miner.add_log_message(
        "2026-01-01T10:00:05Z ERROR checkout payment timeout after 4500 ms for ip 10.0.1.88"
    )
    assert m1.cluster_id == m2.cluster_id
    assert m1.is_new is True
    assert m2.is_new is False
    assert "<IP>" in m2.template
    assert "<NUM>" in m2.template
    assert m2.cluster_size == 2


def test_drain3_persistence_roundtrip(tmp_path: Path) -> None:
    state_file = tmp_path / "drain3_state.json"
    miner1 = LogTemplateMiner(persist_path=state_file)
    orig = miner1.add_log_message("INFO payment succeeded order 12345 latency 110 ms")
    miner1.save_state()
    assert state_file.exists()

    miner2 = LogTemplateMiner.load_state(state_file)
    reloaded = miner2.add_log_message("INFO payment succeeded order 98765 latency 140 ms")
    assert reloaded.cluster_id == orig.cluster_id
    assert reloaded.is_new is False
    assert miner2.cluster_count == 1


def test_new_and_spiking_template_detection() -> None:
    miner = LogTemplateMiner()
    normal_lines = [
        f"INFO gateway request completed in {100 + i} ms" for i in range(10)
    ]
    baseline_windows = [miner.count_window(normal_lines) for _ in range(5)]

    current_logs = list(normal_lines) + [
        f"ERROR checkout upstream_timeout after {3000 + i} ms" for i in range(12)
    ]
    new_matches = miner.detect_new_templates(current_logs)
    assert len(new_matches) == 1
    assert "upstream_timeout" in new_matches[0].template

    current_counts = miner.count_window(current_logs)
    spikes = miner.detect_spiking_templates(
        current_counts,
        baseline_windows,
        z_threshold=3.0,
        min_ratio=2.0,
        min_count=5,
    )
    assert len(spikes) == 1
    assert spikes[0].cluster_id == new_matches[0].cluster_id
    assert spikes[0].current_count >= 12
    assert spikes[0].z_score >= 3.0
