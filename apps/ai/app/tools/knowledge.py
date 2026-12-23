"""Read-only tenant-isolated knowledge search tool (org_id injected server-side)."""

from __future__ import annotations

from app.rag.citations import DEFAULT_MIN_SCORE, build_citations
from app.rag.retrieve import KnowledgeStore

from .base import (
    ToolContext,
    ToolResult,
    build_safe_tool_result,
    validate_service_name,
)


class KnowledgeReadTool:
    """Wraps ``KnowledgeStore.search`` with mandatory server-side ``org_id`` injection."""

    def __init__(
        self,
        store: KnowledgeStore,
        *,
        min_score: float = DEFAULT_MIN_SCORE,
    ) -> None:
        self._store = store
        self._min_score = min_score

    def search(
        self,
        ctx: ToolContext,
        *,
        query: str,
        service: str | None = None,
        top_k: int = 5,
    ) -> ToolResult:
        safe_top_k = max(1, min(top_k, 10))
        safe_svc = validate_service_name(service) if service else None
        # org_id is STRICTLY taken from server-controlled ToolContext, never from LLM arguments.
        hits = self._store.search(
            query,
            org_id=ctx.org_id,
            service=safe_svc,
            top_k=safe_top_k,
        )
        citations, no_hit = build_citations(hits, min_score=self._min_score, top_k=safe_top_k)

        raw_items = [c.model_dump() for c in citations]
        if no_hit:
            text = "[no relevant runbook or postmortem chunks found]"
            summary = "No relevant knowledge documents matched"
        else:
            text = "\n\n".join(
                f"[{c.chunkId}] ({c.title} / {c.heading}, score={c.score:.2f}): {c.excerpt}"
                for c in citations
            )
            summary = f"Found {len(citations)} relevant knowledge citation(s)"

        return build_safe_tool_result(
            tool="knowledge.search",
            query=query,
            source=f"knowledge/{ctx.org_id}",
            kind="runbook_citation",
            text=text,
            summary=summary,
            ctx=ctx,
            raw_items=raw_items,
        )
