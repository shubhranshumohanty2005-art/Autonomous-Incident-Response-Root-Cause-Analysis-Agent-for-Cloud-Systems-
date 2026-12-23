"""Deterministic secret & PII redactor aligned with @opspilot/shared security rules.

MUST run BEFORE storing, embedding, caching, logging, or sending ANY text to ANY LLM provider.
Supports optional per-organization custom literal or regex patterns safely without crashing.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

# Ordered deliberately so multi-line private keys and structured tokens are scrubbed
# before broader key-value or numeric patterns.
_DEFAULT_RULES: tuple[tuple[str, re.Pattern[str], str], ...] = (
    (
        "private_key_block",
        re.compile(
            r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----"
        ),
        "[REDACTED:PRIVATE_KEY]",
    ),
    (
        "bearer_token",
        re.compile(r"\b(Bearer\s+)[A-Za-z0-9\-._~+/]+=*", re.IGNORECASE),
        r"\1[REDACTED:TOKEN]",
    ),
    (
        "api_key_prefixes",
        re.compile(
            r"\b("
            r"gsk_[A-Za-z0-9]{16,}|"
            r"nvapi-[A-Za-z0-9_-]{16,}|"
            r"AIza[0-9A-Za-z_-]{20,}|"
            r"sk-[A-Za-z0-9_-]{16,}|"
            r"gh[pousr]_[A-Za-z0-9]{16,}|"
            r"opsp_[A-Za-z0-9_-]{12,}|"
            r"AKIA[0-9A-Z]{16}"
            r")\b"
        ),
        "[REDACTED:API_KEY]",
    ),
    (
        "jwt_token",
        re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b"),
        "[REDACTED:JWT]",
    ),
    (
        "db_uri_credentials",
        re.compile(
            r"(mongodb(?:\+srv)?|postgres(?:ql)?|redis|mysql)://([^:/\s]+):([^@/\s]+)@",
            re.IGNORECASE,
        ),
        r"\1://\2:[REDACTED:PASS]@",
    ),
    (
        "cookie_or_secret_kv",
        re.compile(
            r"((?:password|passwd|secret|token|api[_-]?key|cookie|set-cookie|authorization)"
            r"\s*[:=]\s*[\"']?)([^\s\"',;}]+)",
            re.IGNORECASE,
        ),
        r"\1[REDACTED:SECRET]",
    ),
    (
        "email_address",
        re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"),
        "[REDACTED:EMAIL]",
    ),
    (
        "credit_card",
        re.compile(r"\b(?:\d[ -]*?){13,16}\b"),
        "[REDACTED:CARD]",
    ),
    (
        "phone_number",
        re.compile(
            r"\b(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{3}[\s.-])\d{3}[\s.-]\d{4}\b"
        ),
        "[REDACTED:PHONE]",
    ),
)

_SENSITIVE_OBJECT_KEYS: frozenset[str] = frozenset(
    {
        "password",
        "passwd",
        "secret",
        "token",
        "apikey",
        "api_key",
        "authorization",
        "cookie",
        "set-cookie",
        "set_cookie",
        "totpcode",
        "totp_code",
        "totpsecret",
        "totp_secret",
        "otp",
        "refreshtoken",
        "refresh_token",
        "privatekey",
        "private_key",
        "internalservicetoken",
        "internal_service_token",
    }
)


@dataclass(frozen=True)
class RedactionResult:
    """Result of applying deterministic secret and PII redaction to text."""

    text: str
    redacted: bool
    matched_rules: tuple[str, ...]


def _compile_custom_pattern(raw: str | re.Pattern[str]) -> re.Pattern[str] | None:
    if isinstance(raw, re.Pattern):
        return raw
    stripped = raw.strip()
    if not stripped:
        return None
    # Guard against excessively long or pathological regex inputs from org settings.
    if len(stripped) > 256:
        return None
    try:
        return re.compile(stripped, re.IGNORECASE)
    except re.error:
        # Ignore invalid org regex safely without crashing ingestion or logging the pattern.
        return None


def redact_text(
    text: str,
    custom_patterns: Sequence[str | re.Pattern[str]] = (),
) -> RedactionResult:
    """Deterministically scrub secrets, credentials, PII, and org-custom patterns from text."""
    if not text:
        return RedactionResult(text="", redacted=False, matched_rules=())

    out = text
    matched: list[str] = []

    for rule_name, pattern, replacement in _DEFAULT_RULES:
        if pattern.search(out):
            matched.append(rule_name)
            out = pattern.sub(replacement, out)

    for idx, raw_pattern in enumerate(custom_patterns):
        compiled = _compile_custom_pattern(raw_pattern)
        if compiled is None:
            continue
        if compiled.search(out):
            matched.append(f"custom_{idx}")
            out = compiled.sub("[REDACTED:CUSTOM]", out)

    return RedactionResult(
        text=out,
        redacted=bool(matched),
        matched_rules=tuple(matched),
    )


def redact_object(
    value: Any,
    custom_patterns: Sequence[str | re.Pattern[str]] = (),
) -> Any:
    """Recursively redact all strings and sensitive keys in JSON-like structures."""
    if isinstance(value, str):
        return redact_text(value, custom_patterns).text
    if isinstance(value, list):
        return [redact_object(item, custom_patterns) for item in value]
    if isinstance(value, tuple):
        return tuple(redact_object(item, custom_patterns) for item in value)
    if isinstance(value, dict):
        out: dict[Any, Any] = {}
        for k, v in value.items():
            if isinstance(k, str) and k.lower() in _SENSITIVE_OBJECT_KEYS:
                out[k] = "[REDACTED:SECRET]"
            else:
                out[k] = redact_object(v, custom_patterns)
        return out
    return value
