"""Cross-language redactor parity test reading packages/shared/fixtures/redactor-cases.json."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from app.guardrails.redactor import redact_object, redact_text

REPO_ROOT = Path(__file__).resolve().parents[3]
FIXTURE_PATH = REPO_ROOT / "packages" / "shared" / "fixtures" / "redactor-cases.json"
FIXTURES = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))


@pytest.mark.parametrize(
    "case",
    FIXTURES["textCases"],
    ids=[c["name"] for c in FIXTURES["textCases"]],
)
def test_redactor_text_parity_with_shared_fixture(case: dict[str, object]) -> None:
    custom = case["customPatterns"]
    assert isinstance(custom, list)
    expected_rules = case["expectedRules"]
    assert isinstance(expected_rules, list)

    result = redact_text(str(case["input"]), [str(p) for p in custom])
    assert result.text == case["expectedOutput"]
    assert list(result.matched_rules) == expected_rules
    assert result.redacted == bool(expected_rules)


@pytest.mark.parametrize(
    "case",
    FIXTURES["objectCases"],
    ids=[c["name"] for c in FIXTURES["objectCases"]],
)
def test_redactor_object_parity_with_shared_fixture(case: dict[str, object]) -> None:
    custom = case["customPatterns"]
    assert isinstance(custom, list)
    result = redact_object(case["input"], [str(p) for p in custom])
    assert result == case["expectedOutput"]
