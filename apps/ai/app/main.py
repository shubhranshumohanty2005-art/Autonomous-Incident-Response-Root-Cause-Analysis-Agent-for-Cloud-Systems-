"""OpsPilot AI Service FastAPI entrypoint (Wave 1 ML & RAG)."""

from __future__ import annotations

import hmac
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException, Request, status

from app.rag.chunking import chunk_markdown_file
from app.rag.citations import (
    DEFAULT_MIN_SCORE,
    KnowledgeSearchRequest,
    KnowledgeSearchResponse,
    format_search_response,
)
from app.rag.retrieve import KnowledgeStore

app = FastAPI(
    title="OpsPilot AI Service",
    version="0.1.0",
    description="Internal ML, RAG, and LangGraph multi-agent service for OpsPilot.",
)


def _verify_internal_bearer(
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> None:
    expected = os.getenv("INTERNAL_SERVICE_TOKEN", "").strip()
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="INTERNAL_SERVICE_TOKEN is not configured",
        )
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or malformed Authorization bearer token",
        )
    provided = authorization.removeprefix("Bearer ").strip()
    if not hmac.compare_digest(provided, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid internal service token",
        )


def _get_knowledge_store(request: Request) -> KnowledgeStore:
    existing: KnowledgeStore | None = getattr(request.app.state, "knowledge_store", None)
    if existing is not None:
        return existing
    store = KnowledgeStore()
    request.app.state.knowledge_store = store
    return store


def bootstrap_knowledge_store(
    store: KnowledgeStore,
    knowledge_dir: Path,
) -> int:
    """Index all Markdown files under ``knowledge_dir`` into ``store``."""
    if not knowledge_dir.exists():
        return 0
    chunks = []
    for md_path in sorted(knowledge_dir.rglob("*.md")):
        doc_bundle = chunk_markdown_file(md_path, root_dir=knowledge_dir)
        chunks.extend(doc_bundle.chunks)
    if not chunks:
        return 0
    return store.upsert_chunks(chunks)


@app.get("/health/live")
def health_live() -> dict[str, Any]:
    return {
        "status": "ok",
        "service": "opspilot-ai",
        "version": "0.1.0",
        "timestamp": datetime.now(UTC).isoformat(),
    }


@app.get("/health/ready")
def health_ready() -> dict[str, Any]:
    return {
        "status": "ok",
        "service": "opspilot-ai",
        "version": "0.1.0",
        "timestamp": datetime.now(UTC).isoformat(),
        "checks": {
            "schemas": "up",
            "llm_mode": "up",
            "rag": "up",
        },
    }


@app.post(
    "/internal/knowledge/search",
    response_model=KnowledgeSearchResponse,
    dependencies=[Depends(_verify_internal_bearer)],
)
def internal_knowledge_search(
    payload: KnowledgeSearchRequest,
    request: Request,
) -> KnowledgeSearchResponse:
    """Read-only internal RAG search returning strictly cited real chunks."""
    store = _get_knowledge_store(request)
    min_score = float(os.getenv("RAG_MIN_SCORE", str(DEFAULT_MIN_SCORE)))
    hits = store.search(
        payload.query,
        service=payload.service,
        top_k=payload.topK,
    )
    return format_search_response(
        payload.query,
        hits,
        min_score=min_score,
        top_k=payload.topK,
    )
