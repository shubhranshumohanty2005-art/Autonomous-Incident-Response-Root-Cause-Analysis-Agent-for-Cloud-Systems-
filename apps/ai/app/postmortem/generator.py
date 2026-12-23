"""Blameless postmortem generator built strictly from stored incident facts."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field

from app.guardrails.redactor import redact_text
from app.llm.base import LlmMessage, LlmRequest
from app.llm.router import LlmRouter
from app.llm.structured import extract_json_object
from app.schemas.contracts import (
    Postmortem,
    PostmortemFollowUp,
    PostmortemTimelineEntry,
)


class PostmortemDraftContent(BaseModel):
    """Schema validated from the LLM postmortem drafting pass."""

    model_config = ConfigDict(populate_by_name=True)

    summary: str = Field(min_length=5, max_length=2000)
    lessons_learned: list[str] = Field(default_factory=list, max_length=10)


class PostmortemGenerateInput(BaseModel):
    """Input facts for generating a blameless draft postmortem."""

    model_config = ConfigDict(populate_by_name=True)

    orgId: str = Field(min_length=1, max_length=128)
    incidentId: str = Field(min_length=1, max_length=128)
    title: str = Field(min_length=1, max_length=240)
    impact: str = Field(default="Service degradation observed during incident window.")
    rootCause: str | None = None
    summaryFacts: str | None = None
    timeline: list[PostmortemTimelineEntry] = Field(default_factory=list)
    evidenceIds: list[str] = Field(default_factory=list)
    actionsTaken: list[str] = Field(default_factory=list)
    followUps: list[PostmortemFollowUp] = Field(default_factory=list)
    timezone: str = Field(default="UTC", max_length=80)
    allowCloudLlm: bool = False
    customRedactionPatterns: list[str] = Field(default_factory=list)


def _resolve_tz(tz_name: str) -> tuple[ZoneInfo | timezone, str]:
    cleaned = (tz_name or "UTC").strip()
    if cleaned.upper() == "UTC":
        return UTC, "UTC"
    try:
        return ZoneInfo(cleaned), cleaned
    except (ZoneInfoNotFoundError, ValueError):
        return UTC, "UTC"


def _format_local_ts(dt: datetime, tz_name: str) -> str:
    tz_obj, label = _resolve_tz(tz_name)
    aware = dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)
    if tz_obj is UTC:
        return aware.astimezone(UTC).strftime("%Y-%m-%d %H:%M UTC")
    return f"{aware.astimezone(tz_obj).strftime('%Y-%m-%d %H:%M')} {label}"


def generate_draft_postmortem(
    inp: PostmortemGenerateInput,
    *,
    router: LlmRouter | None = None,
) -> Postmortem:
    """Create a blameless ``draft`` postmortem grounded strictly in supplied facts.

    Never fabricates evidence IDs and always redacts secrets/PII before LLM egress.
    """
    now = datetime.now(UTC)
    pats = tuple(inp.customRedactionPatterns)

    clean_title = redact_text(inp.title, pats).text
    clean_impact = redact_text(inp.impact, pats).text
    clean_root = redact_text(
        inp.rootCause or "Root cause remains inconclusive pending further verification.",
        pats,
    ).text
    clean_actions = [redact_text(a, pats).text for a in inp.actionsTaken]
    clean_timeline = [
        PostmortemTimelineEntry(
            timestamp=entry.timestamp,
            event=redact_text(entry.event, pats).text,
            source=redact_text(entry.source, pats).text if entry.source else None,
        )
        for entry in sorted(inp.timeline, key=lambda e: e.timestamp)
    ]
    # Preserve strictly supplied evidence IDs (deduplicated).
    valid_ev_ids = list(dict.fromkeys(eid.strip() for eid in inp.evidenceIds if eid.strip()))

    # Build deterministic factual fallback first.
    timeline_preview = "; ".join(
        f"{_format_local_ts(e.timestamp, inp.timezone)}: {e.event}"
        for e in clean_timeline[:5]
    )
    fallback_summary = redact_text(
        (
            inp.summaryFacts
            or (
                f"Blameless draft summary for '{clean_title}'. "
                f"Impact: {clean_impact} "
                f"Root cause: {clean_root}. "
                + (f"Timeline highlights: {timeline_preview}." if timeline_preview else "")
            )
        ).strip(),
        pats,
    ).text
    lessons = [
        "Verify alert thresholds and automated rollback guardrails match service SLOs.",
        "Ensure all remediation evidence and runbooks remain linked for faster triage.",
    ]
    summary = fallback_summary

    if router is not None:
        facts_block = json.dumps(
            {
                "title": clean_title,
                "impact": clean_impact,
                "rootCause": clean_root,
                "evidenceCount": len(valid_ev_ids),
                "actionsTaken": clean_actions,
                "timeline": [
                    f"{_format_local_ts(e.timestamp, inp.timezone)} — {e.event}"
                    for e in clean_timeline[:12]
                ],
            },
            ensure_ascii=True,
        )
        try:
            resp = router.complete(
                LlmRequest(
                    role_name="postmortem",
                    messages=(
                        LlmMessage(
                            role="system",
                            content=(
                                "Write a concise, blameless postmortem summary and up to 3 "
                                "lessons_learned strictly from the provided JSON facts. "
                                "Never blame individuals, never invent evidence IDs, and "
                                "return JSON with keys 'summary' and 'lessons_learned'."
                            ),
                        ),
                        LlmMessage(role="user", content=facts_block),
                    ),
                    org_id=inp.orgId,
                    investigation_id=inp.incidentId,
                    response_format_json=True,
                    max_tokens=512,
                ),
                allow_cloud_llm=inp.allowCloudLlm,
                custom_redaction_patterns=pats,
            )
            parsed = PostmortemDraftContent.model_validate(
                json.loads(extract_json_object(resp.content))
            )
            summary = redact_text(parsed.summary, pats).text
            if parsed.lessons_learned:
                lessons = [redact_text(item, pats).text for item in parsed.lessons_learned[:10]]
        except Exception as exc:
            # Safe deterministic fallback keeps draft grounded in stored facts.
            _ = type(exc).__name__

    return Postmortem(
        id=f"pm-draft-{uuid.uuid4().hex[:10]}",
        incidentId=inp.incidentId,
        title=f"Postmortem: {clean_title}"[:240],
        summary=summary[:4000],
        impact=clean_impact[:4000],
        rootCause=clean_root[:4000],
        timeline=clean_timeline,
        evidenceIds=valid_ev_ids,
        actionsTaken=clean_actions,
        followUps=list(inp.followUps),
        lessonsLearned=lessons,
        status="draft",
        editedBy=None,
        createdAt=now,
        updatedAt=now,
    )
