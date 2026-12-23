"""Heading-aware Markdown chunker preserving hierarchy, metadata, checksums, and chunk IDs."""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

import yaml

from app.schemas.contracts import KnowledgeDoc

KnowledgeKind = Literal["runbook", "postmortem", "architecture", "play_notes"]

_ALLOWED_KINDS: set[str] = {"runbook", "postmortem", "architecture", "play_notes"}
_FRONTMATTER_RE = re.compile(r"\A---\s*\r?\n(.*?)\r?\n---\s*(?:\r?\n|$)", re.DOTALL)
_HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*$")
_FENCE_RE = re.compile(r"^\s*(`{3,}|~{3,})")


@dataclass(frozen=True)
class KnowledgeChunk:
    """Single heading-aware Markdown chunk ready for embedding and indexing."""

    chunk_id: str
    doc_id: str
    title: str
    heading: str
    heading_path: list[str]
    kind: KnowledgeKind
    source_path: str
    services: list[str]
    tags: list[str]
    checksum: str
    text: str
    chunk_index: int
    reference: bool = False


@dataclass(frozen=True)
class ChunkedDocument:
    """Parsed document metadata paired with its deterministic chunks."""

    doc: KnowledgeDoc
    chunks: list[KnowledgeChunk] = field(default_factory=list)


def compute_checksum(content: str) -> str:
    """Return SHA-256 hex digest of normalized UTF-8 content."""
    normalized = content.replace("\r\n", "\n")
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def _parse_frontmatter(raw: str) -> tuple[dict[str, object], str]:
    match = _FRONTMATTER_RE.match(raw)
    if not match:
        return {}, raw
    parsed = yaml.safe_load(match.group(1))
    meta = parsed if isinstance(parsed, dict) else {}
    return meta, raw[match.end() :]


def _slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return slug or "doc"


def _infer_kind(source_path: str, raw_kind: object) -> KnowledgeKind:
    if isinstance(raw_kind, str) and raw_kind in _ALLOWED_KINDS:
        return raw_kind  # type: ignore[return-value]
    lowered = source_path.replace("\\", "/").lower()
    if "postmortem" in lowered:
        return "postmortem"
    if "architecture" in lowered:
        return "architecture"
    if "play" in lowered:
        return "play_notes"
    return "runbook"


def _split_oversized_text(text: str, max_chars: int, overlap_chars: int) -> list[str]:
    cleaned = text.strip()
    if not cleaned:
        return []
    if len(cleaned) <= max_chars:
        return [cleaned]

    paragraphs = re.split(r"\n{2,}", cleaned)
    parts: list[str] = []
    current = ""

    for para in paragraphs:
        para = para.strip()
        if not para:
            continue
        candidate = f"{current}\n\n{para}" if current else para
        if len(candidate) <= max_chars:
            current = candidate
            continue
        if current:
            parts.append(current)
            tail = current[-overlap_chars:].strip() if overlap_chars > 0 else ""
            candidate = f"{tail}\n\n{para}" if tail else para
            if len(candidate) <= max_chars:
                current = candidate
                continue
            current = ""
        # Paragraph itself exceeds max_chars; split cleanly on line/word boundaries.
        start = 0
        step = max(1, max_chars - max(0, overlap_chars))
        while start < len(para):
            end = min(len(para), start + max_chars)
            if end < len(para):
                ws = para.rfind(" ", start, end)
                nl = para.rfind("\n", start, end)
                split_at = max(ws, nl)
                if split_at > start + max_chars // 2:
                    end = split_at
            piece = para[start:end].strip()
            if piece:
                parts.append(piece)
            if end >= len(para):
                break
            start = max(end - overlap_chars, start + step if end == start else start + 1)
            if end - overlap_chars > start:
                start = end - overlap_chars

    if current:
        parts.append(current)
    return parts


def _make_chunk_id(doc_id: str, chunk_index: int, heading: str, text: str) -> str:
    digest = hashlib.sha256(f"{doc_id}|{chunk_index}|{heading}|{text}".encode()).hexdigest()[:10]
    return f"{doc_id}::c{chunk_index:03d}::{digest}"


def chunk_markdown_text(
    raw_text: str,
    source_path: str,
    *,
    max_chars: int = 1200,
    overlap_chars: int = 120,
    indexed_at: datetime | None = None,
) -> ChunkedDocument:
    """Chunk Markdown content along heading boundaries while preserving hierarchy and metadata."""
    if max_chars < 100:
        raise ValueError("max_chars must be >= 100")
    if overlap_chars < 0 or overlap_chars >= max_chars:
        raise ValueError("overlap_chars must satisfy 0 <= overlap_chars < max_chars")

    normalized = raw_text.replace("\r\n", "\n")
    checksum = compute_checksum(normalized)
    meta, body = _parse_frontmatter(normalized)

    stem = Path(source_path).stem
    doc_id = str(meta.get("id") or _slugify(stem))
    kind = _infer_kind(source_path, meta.get("kind"))

    raw_services = meta.get("services")
    services = (
        [str(s).strip() for s in raw_services if str(s).strip()]
        if isinstance(raw_services, list)
        else []
    )
    raw_tags = meta.get("tags")
    tags = (
        [str(t).strip() for t in raw_tags if str(t).strip()]
        if isinstance(raw_tags, list)
        else []
    )
    reference = bool(meta.get("reference", False))

    title = str(meta.get("title") or "").strip()

    # Walk lines tracking fenced code blocks and active heading hierarchy.
    heading_stack: list[tuple[int, str]] = []
    sections: list[tuple[list[str], list[str]]] = []
    current_lines: list[str] = []
    in_fence = False
    fence_marker = ""

    def flush_section() -> None:
        nonlocal current_lines
        content = "\n".join(current_lines).strip()
        current_lines = []
        if content:
            path = [h for _, h in heading_stack] if heading_stack else [title or stem]
            sections.append((path, content.splitlines()))

    for line in body.split("\n"):
        fence_match = _FENCE_RE.match(line)
        if fence_match:
            marker = fence_match.group(1)[0]
            if not in_fence:
                in_fence = True
                fence_marker = marker
            elif marker == fence_marker:
                in_fence = False
                fence_marker = ""
            current_lines.append(line)
            continue

        if not in_fence:
            heading_match = _HEADING_RE.match(line)
            if heading_match:
                flush_section()
                level = len(heading_match.group(1))
                heading_text = heading_match.group(2).strip()
                if not title and level == 1:
                    title = heading_text
                while heading_stack and heading_stack[-1][0] >= level:
                    heading_stack.pop()
                heading_stack.append((level, heading_text))
                continue

        current_lines.append(line)

    flush_section()

    if not title:
        title = stem.replace("-", " ").replace("_", " ").title()

    chunks: list[KnowledgeChunk] = []
    for path, lines in sections:
        section_text = "\n".join(lines).strip()
        heading = " > ".join(path)
        for piece in _split_oversized_text(section_text, max_chars, overlap_chars):
            chunk_index = len(chunks)
            full_text = f"{heading}\n\n{piece}" if heading else piece
            chunk_id = _make_chunk_id(doc_id, chunk_index, heading, full_text)
            chunks.append(
                KnowledgeChunk(
                    chunk_id=chunk_id,
                    doc_id=doc_id,
                    title=title,
                    heading=heading,
                    heading_path=list(path),
                    kind=kind,
                    source_path=source_path.replace("\\", "/"),
                    services=list(services),
                    tags=list(tags),
                    checksum=checksum,
                    text=full_text,
                    chunk_index=chunk_index,
                    reference=reference,
                )
            )

    doc = KnowledgeDoc(
        id=doc_id,
        title=title,
        kind=kind,
        sourcePath=source_path.replace("\\", "/"),
        services=services,
        tags=tags,
        chunkCount=len(chunks),
        checksum=checksum,
        indexedAt=indexed_at or datetime.now(UTC),
    )
    return ChunkedDocument(doc=doc, chunks=chunks)


def chunk_markdown_file(
    file_path: Path,
    *,
    root_dir: Path | None = None,
    max_chars: int = 1200,
    overlap_chars: int = 120,
    indexed_at: datetime | None = None,
) -> ChunkedDocument:
    """Read and chunk a Markdown file from disk using a portable relative sourcePath."""
    raw = file_path.read_text(encoding="utf-8")
    if root_dir is not None:
        try:
            rel_path = file_path.resolve().relative_to(root_dir.resolve()).as_posix()
        except ValueError:
            rel_path = file_path.as_posix()
    else:
        rel_path = file_path.as_posix()
    return chunk_markdown_text(
        raw,
        rel_path,
        max_chars=max_chars,
        overlap_chars=overlap_chars,
        indexed_at=indexed_at,
    )
