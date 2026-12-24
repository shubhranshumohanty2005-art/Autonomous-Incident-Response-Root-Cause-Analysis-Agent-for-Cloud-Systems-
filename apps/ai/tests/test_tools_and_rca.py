"""Tests for read-only typed investigation tools and transparent RCA weighted scoring."""

from datetime import UTC, datetime, timedelta

import pytest

from app.rag.chunking import chunk_markdown_text
from app.rag.embed import OfflineTestEmbedder
from app.rag.retrieve import KnowledgeStore
from app.rca import (
    DEFAULT_WEIGHTS,
    CandidateSignals,
    DependencyGraph,
    score_candidates,
)
from app.tools import (
    GitHistoryReadTool,
    KnowledgeReadTool,
    LokiReadTool,
    PrometheusReadTool,
    ReadOnlyToolError,
    TempoReadTool,
    ToolContext,
    build_safe_logql,
    render_promql_template,
)


def _make_ctx(org_id: str = "org-1") -> ToolContext:
    now = datetime(2026, 12, 23, 12, 0, 0, tzinfo=UTC)
    return ToolContext(
        org_id=org_id,
        incident_id="inc-42",
        start_time=now - timedelta(minutes=15),
        end_time=now,
        custom_redaction_patterns=(r"INTERNAL-\d+",),
    )


def test_prometheus_tool_allows_only_allowlisted_templates() -> None:
    sql = render_promql_template("error_rate", "checkout")
    assert 'service="checkout"' in sql

    with pytest.raises(ReadOnlyToolError):
        render_promql_template('sum(up{job="secret"})', "checkout")

    with pytest.raises(ReadOnlyToolError):
        render_promql_template("error_rate", 'checkout"} or up{job="x')

    tool = PrometheusReadTool(fixture_metrics={("checkout", "error_rate"): 0.42})
    res = tool.query_template(_make_ctx(), template_name="error_rate", service="checkout")
    assert "0.42" in res.framed_excerpt
    assert "<untrusted_data" in res.framed_excerpt


def test_loki_tempo_git_and_knowledge_tools_are_readonly_and_redacted() -> None:
    ctx = _make_ctx("org-alpha")

    # Loki escapes quotes & redacts secrets
    logql = build_safe_logql("payment", level="error", contains='timeout "boom"')
    assert 'service="payment"' in logql
    loki = LokiReadTool(
        fixture_logs={"payment": ["ERROR token=gsk_1234567890abcdef12345678 INTERNAL-77 timeout"]}
    )
    loki_res = loki.query_logs(ctx, service="payment", level="error")
    assert "gsk_1234567890abcdef12345678" not in loki_res.framed_excerpt
    assert "INTERNAL-77" not in loki_res.framed_excerpt

    # Tempo returns traces & edges
    tempo = TempoReadTool(
        fixture_traces={
            "checkout": [
                {
                    "traceId": "t-1",
                    "rootService": "checkout",
                    "durationMs": 1200,
                    "error": True,
                    "edges": [["gateway", "checkout"], ["checkout", "payment"]],
                }
            ]
        }
    )
    tr_res = tempo.search_traces(ctx, service="checkout")
    assert tr_res.raw_items[0]["edges"] == [["gateway", "checkout"], ["checkout", "payment"]]

    # Git history validates SHA and redacts diffs
    git_tool = GitHistoryReadTool(
        fixture_deploys={
            "payment": [
                {
                    "commitSha": "abc1234",
                    "author": "alice@acme.example",
                    "diffSummary": "Bump pool size; password=SuperSecret123",
                    "deployedAt": "2026-12-23T11:50:00Z",
                }
            ]
        }
    )
    with pytest.raises(ReadOnlyToolError):
        git_tool.recent_changes(ctx, service="payment", commit_sha="abc1234; rm -rf /")
    git_res = git_tool.recent_changes(ctx, service="payment", commit_sha="abc1234")
    assert "SuperSecret123" not in git_res.framed_excerpt
    assert "alice@acme.example" not in git_res.framed_excerpt

    # Knowledge tool injects org_id strictly from ToolContext
    store = KnowledgeStore(
        url=":memory:",
        collection_name="test_tool_kb",
        embedder=OfflineTestEmbedder(),
    )
    doc_a = chunk_markdown_text(
        "---\nid: rb-a\ntitle: Alpha Runbook\nkind: runbook\nservices: [payment]\n---\n"
        "# Payment\nAlpha payment restart procedure.",
        "rb-a.md",
    )
    doc_b = chunk_markdown_text(
        "---\nid: rb-b\ntitle: Beta Secret\nkind: runbook\nservices: [payment]\n---\n"
        "# Payment\nBeta confidential procedure.",
        "rb-b.md",
    )
    store.upsert_chunks(doc_a.chunks, org_id="org-alpha")
    store.upsert_chunks(doc_b.chunks, org_id="org-beta")
    kb_tool = KnowledgeReadTool(store)
    kb_res = kb_tool.search(ctx, query="payment procedure")
    assert "Alpha" in kb_res.framed_excerpt
    assert "Beta" not in kb_res.framed_excerpt

    # Confirm zero runtime control methods exist on any tool.
    for tool in (loki, PrometheusReadTool(), tempo, git_tool, kb_tool):
        for forbidden in ("restart", "rollback", "scale", "feature_flag", "shell", "execute"):
            assert not hasattr(tool, forbidden)


def test_rca_dependency_graph_and_weighted_scoring() -> None:
    assert abs(sum(DEFAULT_WEIGHTS.values()) - 1.0) < 1e-9

    graph = DependencyGraph.from_config_and_traces(
        service_dependencies={"gateway": ["checkout"], "checkout": ["payment"]},
        trace_edges=[("payment", "postgres")],
    )
    assert graph.upstream_callers("payment") == {"gateway", "checkout"}
    assert graph.downstream_dependencies("gateway") == {"checkout", "payment", "postgres"}

    t0 = datetime(2026, 12, 23, 11, 45, 0, tzinfo=UTC)
    ranked = score_candidates(
        [
            CandidateSignals(
                service="gateway",
                anomaly_strength=0.6,
                onset_at=t0 + timedelta(minutes=5),
                deploy_minutes_before=None,
                log_novelty=0.1,
                similar_incident=0.1,
                evidence_ids=("ev-gw",),
            ),
            CandidateSignals(
                service="payment",
                anomaly_strength=0.95,
                onset_at=t0,
                deploy_minutes_before=5.0,
                log_novelty=0.85,
                similar_incident=0.8,
                evidence_ids=("ev-pay-1", "ev-pay-2"),
            ),
        ],
        graph,
        alerting_services=["gateway", "payment"],
    )
    assert ranked[0].service == "payment"
    assert ranked[0].rank == 1
    assert ranked[0].score > ranked[1].score
    assert ranked[0].breakdown.onsetOrder == 1.0
    assert ranked[0].breakdown.graphPosition > ranked[1].breakdown.graphPosition


def test_loki_empty_fixture_logs_does_not_fallback_to_env_url(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Empty fixture_logs dict must not fall through to LOKI_URL and raise ReadOnlyToolError."""
    monkeypatch.setenv("LOKI_URL", "http://127.0.0.1:1")
    loki = LokiReadTool(fixture_logs={})
    res = loki.query_logs(_make_ctx("org-alpha"), service="gateway", limit=10)
    assert res.raw_items == []
    assert "[no matching log lines]" in res.framed_excerpt
