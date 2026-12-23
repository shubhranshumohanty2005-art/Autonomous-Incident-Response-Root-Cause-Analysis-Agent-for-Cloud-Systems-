"""Prompt-injection detection and untrusted-data framing for logs and RAG chunks.

Re-exports the canonical Wave 2 implementation from ``app.guardrails.injection`` for
backward compatibility with Wave 1 callers.
"""

from app.guardrails.injection import (
    SanitizedContent,
    detect_injection_signals,
    format_untrusted_context,
    guard_rag_document,
    sanitize_untrusted_text,
)

__all__ = [
    "SanitizedContent",
    "detect_injection_signals",
    "format_untrusted_context",
    "guard_rag_document",
    "sanitize_untrusted_text",
]
