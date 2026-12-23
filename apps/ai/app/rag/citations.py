"""Strict @opspilot/shared KnowledgeCitation builder with explicit no-hit gating."""

from __future__ import annotations

from collections.abc import Sequence

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.contracts import KnowledgeCitation

from .retrieve import SearchResult

DEFAULT_MIN_SCORE = 0.28
DEFAULT_MAX_EXCERPT_CHARS = 360


class KnowledgeSearchRequest(BaseModel):
    """Matches @opspilot/shared KnowledgeSearchRequestSchema with mandatory orgId."""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    orgId: str = Field(min_length=1, max_length=128)
    query: str = Field(min_length=2, max_length=500)
    service: str | None = Field(default=None, max_length=64)
    topK: int = Field(default=5, ge=1, le=20)


class KnowledgeSearchResponse(BaseModel):
    """Matches @opspilot/shared KnowledgeSearchResponseSchema."""

    model_config = ConfigDict(populate_by_name=True)

    query: str
    citations: list[KnowledgeCitation]
    noRelevantMatch: bool


def _truncate_excerpt(text: str, max_chars: int) -> str:
    cleaned = " ".join(text.split())
    if len(cleaned) <= max_chars:
        return cleaned
    cutoff = cleaned.rfind(" ", 0, max_chars)
    if cutoff < max_chars // 2:
        cutoff = max_chars
    return cleaned[:cutoff].rstrip() + "..."


def build_citations(
    results: Sequence[SearchResult],
    *,
    min_score: float = DEFAULT_MIN_SCORE,
    top_k: int = 5,
    max_excerpt_chars: int = DEFAULT_MAX_EXCERPT_CHARS,
) -> tuple[list[KnowledgeCitation], bool]:
    """Convert real SearchResult hits into validated KnowledgeCitation objects.

    Returns ``(citations, no_relevant_match)``. Never fabricates or pads citations when
    results are empty or below ``min_score``.
    """
    if not results:
        return [], True

    ordered = sorted(results, key=lambda r: r.score, reverse=True)
    if ordered[0].score < min_score:
        return [], True

    citations: list[KnowledgeCitation] = []
    seen_ids: set[str] = set()
    for hit in ordered:
        if hit.score < min_score:
            continue
        if not hit.chunk_id or hit.chunk_id in seen_ids:
            continue
        seen_ids.add(hit.chunk_id)
        citations.append(
            KnowledgeCitation(
                chunkId=hit.chunk_id,
                docId=hit.doc_id,
                title=hit.title,
                heading=hit.heading,
                sourcePath=hit.source_path,
                excerpt=_truncate_excerpt(hit.text, max_excerpt_chars),
                score=max(0.0, min(1.0, float(hit.score))),
            )
        )
        if len(citations) >= top_k:
            break

    return citations, len(citations) == 0


def format_search_response(
    query: str,
    results: Sequence[SearchResult],
    *,
    min_score: float = DEFAULT_MIN_SCORE,
    top_k: int = 5,
) -> KnowledgeSearchResponse:
    """Build a contract-valid KnowledgeSearchResponse."""
    citations, no_relevant_match = build_citations(
        results,
        min_score=min_score,
        top_k=top_k,
    )
    return KnowledgeSearchResponse(
        query=query,
        citations=citations,
        noRelevantMatch=no_relevant_match,
    )
