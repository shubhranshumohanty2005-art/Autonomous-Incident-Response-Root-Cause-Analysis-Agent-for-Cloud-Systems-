"""OpsPilot Retrieval-Augmented Generation (RAG) pipeline."""

from .chunking import ChunkedDocument, KnowledgeChunk, chunk_markdown_file, chunk_markdown_text
from .citations import KnowledgeSearchResponse, build_citations, format_search_response
from .embed import Embedder, OfflineTestEmbedder, SentenceTransformerEmbedder, get_embedder
from .retrieve import KnowledgeStore, SearchResult
from .sanitize import (
    SanitizedContent,
    detect_injection_signals,
    format_untrusted_context,
    sanitize_untrusted_text,
)

__all__ = [
    "ChunkedDocument",
    "Embedder",
    "KnowledgeChunk",
    "KnowledgeSearchResponse",
    "KnowledgeStore",
    "OfflineTestEmbedder",
    "SanitizedContent",
    "SearchResult",
    "SentenceTransformerEmbedder",
    "build_citations",
    "chunk_markdown_file",
    "chunk_markdown_text",
    "detect_injection_signals",
    "format_search_response",
    "format_untrusted_context",
    "get_embedder",
    "sanitize_untrusted_text",
]
