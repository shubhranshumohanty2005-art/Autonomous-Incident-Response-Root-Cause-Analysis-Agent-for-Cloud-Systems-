"""Tests for internal FastAPI knowledge search endpoint authentication and contract."""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app, bootstrap_knowledge_store
from app.rag.embed import OfflineTestEmbedder
from app.rag.retrieve import KnowledgeStore

REPO_ROOT = Path(__file__).resolve().parents[3]
KNOWLEDGE_DIR = REPO_ROOT / "knowledge"


def test_internal_knowledge_search_auth_and_response_contract(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    store = KnowledgeStore(
        url=":memory:",
        collection_name="test_api_rag",
        embedder=OfflineTestEmbedder(),
    )
    count = bootstrap_knowledge_store(store, KNOWLEDGE_DIR, org_id="org-test")
    assert count > 0
    app.state.knowledge_store = store
    client = TestClient(app)

    # Fails closed when token env var is absent
    monkeypatch.delenv("INTERNAL_SERVICE_TOKEN", raising=False)
    r_unconfigured = client.post(
        "/internal/knowledge/search",
        json={"orgId": "org-test", "query": "checkout timeout"},
    )
    assert r_unconfigured.status_code == 503

    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", "test-secret-token-123")

    # Missing header -> 401
    r_missing = client.post(
        "/internal/knowledge/search",
        json={"orgId": "org-test", "query": "checkout timeout"},
    )
    assert r_missing.status_code == 401

    # Wrong token -> 401
    r_bad = client.post(
        "/internal/knowledge/search",
        headers={"Authorization": "Bearer wrong-token"},
        json={"orgId": "org-test", "query": "checkout timeout"},
    )
    assert r_bad.status_code == 401

    # Missing orgId -> 422 validation error (mandatory tenant filter)
    r_no_org = client.post(
        "/internal/knowledge/search",
        headers={"Authorization": "Bearer test-secret-token-123"},
        json={"query": "checkout timeout"},
    )
    assert r_no_org.status_code == 422

    # Valid token -> cited results matching KnowledgeSearchResponseSchema
    r_ok = client.post(
        "/internal/knowledge/search",
        headers={"Authorization": "Bearer test-secret-token-123"},
        json={
            "orgId": "org-test",
            "query": "checkout upstream timeout rollback",
            "service": "checkout",
            "topK": 3,
        },
    )
    assert r_ok.status_code == 200
    body = r_ok.json()
    assert set(body.keys()) == {"query", "citations", "noRelevantMatch"}
    assert body["noRelevantMatch"] is False
    assert 1 <= len(body["citations"]) <= 3
    for cite in body["citations"]:
        assert set(cite.keys()) == {
            "chunkId",
            "docId",
            "title",
            "heading",
            "sourcePath",
            "excerpt",
            "score",
        }
        assert "::c" in cite["chunkId"]

    # Irrelevant query -> noRelevantMatch=True
    r_miss = client.post(
        "/internal/knowledge/search",
        headers={"Authorization": "Bearer test-secret-token-123"},
        json={
            "orgId": "org-test",
            "query": "quantum banana volcano astrophysics",
            "topK": 3,
        },
    )
    assert r_miss.status_code == 200
    miss_body = r_miss.json()
    assert miss_body["noRelevantMatch"] is True
    assert miss_body["citations"] == []

    # Clean up test override
    app.state.knowledge_store = None


def test_422_validation_error_does_not_echo_raw_secrets(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", "test-internal-token")
    client = TestClient(app)
    canary = "nvapi-DO_NOT_ECHO_THIS_IN_422_ERROR_987654"
    resp = client.post(
        "/internal/investigate",
        headers={"Authorization": "Bearer test-internal-token"},
        json={
            "orgId": "org-sec",
            "incidentId": "inc-422-sec",
            "title": f"Leak test Bearer {canary}",
            "services": ["checkout"],
            "logs": {"checkout": [f"ERROR token={canary}"]},
        },
    )
    assert resp.status_code == 422
    assert canary not in resp.text
    for item in resp.json().get("detail", []):
        assert "input" not in item
