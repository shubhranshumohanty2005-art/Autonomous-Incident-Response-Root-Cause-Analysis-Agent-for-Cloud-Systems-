"""Qdrant vector store wrapper with hybrid dense + BM25 search and RRF reranking."""

from __future__ import annotations

import math
import os
import re
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from qdrant_client import QdrantClient, models
from rank_bm25 import BM25Okapi

from .chunking import KnowledgeChunk
from .embed import Embedder, get_embedder

DEFAULT_COLLECTION = "opspilot_knowledge"
_CHUNK_NAMESPACE = uuid.UUID("7f3b8c52-8d9e-4c4e-9a4a-6b1c2d3e4f50")
_TOKEN_RE = re.compile(r"[a-z0-9_]+")
_STOPWORDS = frozenset(
    {
        "the",
        "and",
        "for",
        "with",
        "that",
        "this",
        "from",
        "are",
        "was",
        "were",
        "when",
        "what",
        "how",
        "why",
        "can",
        "into",
        "over",
        "under",
        "after",
        "before",
    }
)


def _tokenize(text: str) -> list[str]:
    return [t for t in _TOKEN_RE.findall(text.lower()) if len(t) > 1 and t not in _STOPWORDS]


def chunk_point_id(chunk_id: str) -> str:
    """Deterministic UUIDv5 point ID derived from a chunk's real chunkId."""
    return str(uuid.uuid5(_CHUNK_NAMESPACE, chunk_id))


@dataclass(frozen=True)
class SearchResult:
    """Ranked hybrid search hit backed by a real indexed chunk."""

    chunk_id: str
    doc_id: str
    title: str
    heading: str
    source_path: str
    text: str
    services: list[str]
    kind: str
    tags: list[str]
    dense_score: float
    bm25_score: float
    rrf_score: float
    score: float


class KnowledgeStore:
    """Hybrid dense (Qdrant) + lexical (BM25) knowledge retrieval store."""

    def __init__(
        self,
        *,
        client: QdrantClient | None = None,
        url: str | None = None,
        collection_name: str | None = None,
        embedder: Embedder | None = None,
        rrf_k: int = 60,
    ) -> None:
        self.embedder = embedder or get_embedder()
        self.collection_name = (
            collection_name or os.getenv("QDRANT_COLLECTION") or DEFAULT_COLLECTION
        )
        self.rrf_k = rrf_k
        if client is not None:
            self.client = client
        else:
            resolved_url = url or os.getenv("QDRANT_URL") or ":memory:"
            if resolved_url == ":memory:":
                self.client = QdrantClient(location=":memory:")
            else:
                self.client = QdrantClient(url=resolved_url)

    def ensure_collection(self) -> None:
        """Create Qdrant collection with cosine distance if it does not yet exist."""
        if self.client.collection_exists(self.collection_name):
            return
        self.client.create_collection(
            collection_name=self.collection_name,
            vectors_config=models.VectorParams(
                size=self.embedder.dimension,
                distance=models.Distance.COSINE,
            ),
        )

    def count(self) -> int:
        if not self.client.collection_exists(self.collection_name):
            return 0
        res = self.client.count(collection_name=self.collection_name, exact=True)
        return int(res.count)

    def upsert_chunks(self, chunks: Sequence[KnowledgeChunk]) -> int:
        """Embed and idempotently upsert knowledge chunks into Qdrant."""
        if not chunks:
            return 0
        self.ensure_collection()
        vectors = self.embedder.embed_documents([c.text for c in chunks])
        points = [
            models.PointStruct(
                id=chunk_point_id(chunk.chunk_id),
                vector=vector,
                payload={
                    "chunkId": chunk.chunk_id,
                    "docId": chunk.doc_id,
                    "title": chunk.title,
                    "heading": chunk.heading,
                    "headingPath": chunk.heading_path,
                    "kind": chunk.kind,
                    "sourcePath": chunk.source_path,
                    "services": chunk.services,
                    "tags": chunk.tags,
                    "checksum": chunk.checksum,
                    "text": chunk.text,
                    "chunkIndex": chunk.chunk_index,
                    "reference": chunk.reference,
                },
            )
            for chunk, vector in zip(chunks, vectors, strict=True)
        ]
        self.client.upsert(collection_name=self.collection_name, points=points, wait=True)
        return len(points)

    def _build_filter(
        self,
        *,
        service: str | None = None,
        kind: str | None = None,
    ) -> models.Filter | None:
        conditions: list[models.Condition] = []
        if service:
            conditions.append(
                models.FieldCondition(key="services", match=models.MatchValue(value=service))
            )
        if kind:
            conditions.append(
                models.FieldCondition(key="kind", match=models.MatchValue(value=kind))
            )
        return models.Filter(must=conditions) if conditions else None

    def _scroll_all(self, qfilter: models.Filter | None) -> list[dict[str, Any]]:
        records: list[dict[str, Any]] = []
        offset: Any = None
        while True:
            batch, next_offset = self.client.scroll(
                collection_name=self.collection_name,
                scroll_filter=qfilter,
                limit=256,
                offset=offset,
                with_payload=True,
                with_vectors=False,
            )
            for point in batch:
                if point.payload:
                    records.append(dict(point.payload))
            if next_offset is None:
                break
            offset = next_offset
        return records

    def search(
        self,
        query: str,
        *,
        service: str | None = None,
        kind: str | None = None,
        top_k: int = 5,
        candidate_k: int = 25,
    ) -> list[SearchResult]:
        """Run hybrid dense + BM25 search with RRF fusion and cross-signal reranking."""
        cleaned_query = query.strip()
        if not cleaned_query or top_k <= 0:
            return []
        if not self.client.collection_exists(self.collection_name):
            return []

        qfilter = self._build_filter(service=service, kind=kind)
        corpus = self._scroll_all(qfilter)
        if not corpus:
            return []

        by_chunk_id: dict[str, dict[str, Any]] = {
            str(item["chunkId"]): item for item in corpus if "chunkId" in item
        }

        # 1. Dense search via Qdrant
        query_vector = self.embedder.embed_query(cleaned_query)
        dense_response = self.client.query_points(
            collection_name=self.collection_name,
            query=query_vector,
            query_filter=qfilter,
            limit=min(candidate_k, len(by_chunk_id)),
            with_payload=True,
        )
        dense_scores: dict[str, float] = {}
        dense_ranks: dict[str, int] = {}
        for rank, point in enumerate(dense_response.points, start=1):
            payload = point.payload or {}
            cid = str(payload.get("chunkId", ""))
            if not cid:
                continue
            dense_scores[cid] = max(0.0, float(point.score))
            dense_ranks[cid] = rank

        # 2. Lexical BM25 search over filtered candidates
        query_tokens = _tokenize(cleaned_query)
        bm25_scores: dict[str, float] = {}
        bm25_ranks: dict[str, int] = {}
        if query_tokens:
            chunk_ids = list(by_chunk_id.keys())
            tokenized_docs = [
                _tokenize(
                    " ".join(
                        [
                            str(by_chunk_id[cid].get("title", "")),
                            str(by_chunk_id[cid].get("heading", "")),
                            " ".join(by_chunk_id[cid].get("tags", [])),
                            str(by_chunk_id[cid].get("text", "")),
                        ]
                    )
                )
                for cid in chunk_ids
            ]
            if any(tokenized_docs):
                bm25 = BM25Okapi(tokenized_docs)
                raw_scores = bm25.get_scores(query_tokens)
                ranked = sorted(
                    zip(chunk_ids, raw_scores, strict=True),
                    key=lambda pair: float(pair[1]),
                    reverse=True,
                )
                for rank, (cid, raw_score) in enumerate(ranked[:candidate_k], start=1):
                    score_val = float(raw_score)
                    if score_val > 0.0:
                        bm25_scores[cid] = score_val
                        bm25_ranks[cid] = rank

        # 3. Reciprocal Rank Fusion + cross-signal reranking bonus
        all_candidates = set(dense_ranks.keys()) | set(bm25_ranks.keys())
        if not all_candidates:
            return []

        max_bm25 = max(bm25_scores.values(), default=0.0)
        q_token_set = set(query_tokens)
        max_possible_rrf = 2.0 / (self.rrf_k + 1)

        results: list[SearchResult] = []
        for cid in all_candidates:
            payload = by_chunk_id[cid]
            d_score = dense_scores.get(cid, 0.0)
            b_raw = bm25_scores.get(cid, 0.0)
            b_norm = (b_raw / max_bm25) if max_bm25 > 0.0 else 0.0

            rrf = 0.0
            if cid in dense_ranks:
                rrf += 1.0 / (self.rrf_k + dense_ranks[cid])
            if cid in bm25_ranks:
                rrf += 1.0 / (self.rrf_k + bm25_ranks[cid])

            # Cross-signal token coverage on title/heading/text.
            doc_tokens = set(
                _tokenize(
                    " ".join(
                        [
                            str(payload.get("title", "")),
                            str(payload.get("heading", "")),
                            " ".join(payload.get("tags", [])),
                            str(payload.get("text", "")),
                        ]
                    )
                )
            )
            coverage = (len(q_token_set & doc_tokens) / len(q_token_set)) if q_token_set else 0.0
            # Weighted score bounded in [0, 1] reflecting REAL retrieval relevance:
            # pure weak dense-only noise without lexical overlap stays low so no-hit fires cleanly.
            rrf_norm = rrf / max_possible_rrf if max_possible_rrf > 0 else 0.0
            combined = 0.45 * min(1.0, d_score) + 0.35 * b_norm + 0.20 * coverage
            if cid in dense_ranks and cid in bm25_ranks:
                combined = min(1.0, combined + 0.08 * rrf_norm)
            elif b_raw == 0.0 and d_score < 0.35:
                combined *= 0.5

            if not math.isfinite(combined):
                combined = 0.0
            bounded = max(0.0, min(1.0, combined))

            results.append(
                SearchResult(
                    chunk_id=cid,
                    doc_id=str(payload.get("docId", "")),
                    title=str(payload.get("title", "")),
                    heading=str(payload.get("heading", "")),
                    source_path=str(payload.get("sourcePath", "")),
                    text=str(payload.get("text", "")),
                    services=[str(s) for s in payload.get("services", [])],
                    kind=str(payload.get("kind", "runbook")),
                    tags=[str(t) for t in payload.get("tags", [])],
                    dense_score=d_score,
                    bm25_score=b_raw,
                    rrf_score=rrf,
                    score=round(bounded, 4),
                )
            )

        results.sort(key=lambda r: (r.score, r.rrf_score, r.dense_score), reverse=True)
        return results[:top_k]
