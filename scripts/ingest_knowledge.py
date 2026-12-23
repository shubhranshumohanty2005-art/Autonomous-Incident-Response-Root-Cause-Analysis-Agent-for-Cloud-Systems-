#!/usr/bin/env python3
"""Ingest curated Markdown knowledge documents under ``knowledge/`` into Qdrant."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
AI_APP_ROOT = REPO_ROOT / "apps" / "ai"
if str(AI_APP_ROOT) not in sys.path:
    sys.path.insert(0, str(AI_APP_ROOT))

from app.rag.chunking import chunk_markdown_file
from app.rag.embed import get_embedder
from app.rag.retrieve import DEFAULT_COLLECTION, KnowledgeStore


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Index OpsPilot knowledge corpus into Qdrant")
    parser.add_argument(
        "--knowledge-dir",
        default=str(REPO_ROOT / "knowledge"),
        help="Path to Markdown knowledge directory",
    )
    parser.add_argument(
        "--qdrant-url",
        default=None,
        help="Qdrant URL (e.g. http://localhost:6335). Omit to use QDRANT_URL or :memory:",
    )
    parser.add_argument(
        "--in-memory",
        action="store_true",
        help="Use ephemeral in-memory Qdrant store (smoke test mode)",
    )
    parser.add_argument(
        "--collection",
        default=DEFAULT_COLLECTION,
        help="Target Qdrant collection name",
    )
    parser.add_argument(
        "--org-id",
        default="org-default",
        help="Organization tenant ID owning the ingested knowledge chunks (default: org-default)",
    )
    parser.add_argument(
        "--test-query",
        default=None,
        help="Optional query executed immediately after ingestion to verify retrieval",
    )
    args = parser.parse_args(argv)

    knowledge_dir = Path(args.knowledge_dir).resolve()
    if not knowledge_dir.exists():
        print(f"ERROR: Knowledge directory not found: {knowledge_dir}", file=sys.stderr)
        return 1

    md_files = sorted(knowledge_dir.rglob("*.md"))
    if not md_files:
        print(f"ERROR: No Markdown files found under {knowledge_dir}", file=sys.stderr)
        return 1

    embedder = get_embedder()
    target_url = ":memory:" if args.in_memory else args.qdrant_url
    store = KnowledgeStore(
        url=target_url,
        collection_name=args.collection,
        embedder=embedder,
    )

    all_chunks = []
    docs_summary: list[str] = []
    for md_path in md_files:
        bundle = chunk_markdown_file(md_path, root_dir=knowledge_dir)
        all_chunks.extend(bundle.chunks)
        docs_summary.append(
            f"  - {bundle.doc.id} ({bundle.doc.kind}, {bundle.doc.chunkCount} chunks, "
            f"sha256={bundle.doc.checksum[:12]}...)"
        )

    upserted = store.upsert_chunks(all_chunks, org_id=args.org_id)
    print(f"Embedder: {embedder.model_name} (neural={embedder.is_neural}, dim={embedder.dimension})")
    print(f"Collection: {store.collection_name} (org_id={args.org_id}, url={target_url or 'env/default'})")
    print(f"Indexed {len(md_files)} document(s), {upserted} chunk(s) (total={store.count()}):")
    for line in docs_summary:
        print(line)

    if args.test_query:
        hits = store.search(args.test_query, org_id=args.org_id, top_k=3)
        print(f"\nSmoke query: {args.test_query!r}")
        for hit in hits:
            print(f"  - score={hit.score:.4f} chunkId={hit.chunk_id} ({hit.title} / {hit.heading})")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
