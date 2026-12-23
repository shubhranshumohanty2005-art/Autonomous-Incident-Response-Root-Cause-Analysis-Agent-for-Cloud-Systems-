"""Cross-contract parity tests: TypeScript Zod JSON Schemas vs Python Pydantic v2 models."""

import json
from pathlib import Path
from typing import Any

import jsonschema
import pytest
from fastapi.testclient import TestClient
from pydantic import TypeAdapter, ValidationError

from app.main import app
from app.schemas import (
    Action,
    AgentStep,
    Alert,
    ApiKey,
    AuditLog,
    ChatMessage,
    Deployment,
    EvalRun,
    Evidence,
    Hypothesis,
    Incident,
    KnowledgeDoc,
    Postmortem,
    Service,
    TypedActionParams,
    User,
)

ROOT = Path(__file__).resolve().parents[3]
SCHEMA_DIR = ROOT / "packages" / "shared" / "json-schemas"

MODEL_MAP: dict[str, Any] = {
    "User": User,
    "Service": Service,
    "Deployment": Deployment,
    "Alert": Alert,
    "Incident": Incident,
    "Evidence": Evidence,
    "Hypothesis": Hypothesis,
    "AgentStep": AgentStep,
    "Action": Action,
    "Postmortem": Postmortem,
    "KnowledgeDoc": KnowledgeDoc,
    "ChatMessage": ChatMessage,
    "ApiKey": ApiKey,
    "AuditLog": AuditLog,
    "EvalRun": EvalRun,
}


def test_health_endpoints() -> None:
    client = TestClient(app)
    assert client.get("/health/live").status_code == 200
    assert client.get("/health/ready").json()["status"] == "ok"


@pytest.mark.parametrize("name,model_cls", list(MODEL_MAP.items()))
def test_zod_json_schema_fields_match_pydantic(name: str, model_cls: Any) -> None:
    schema_path = SCHEMA_DIR / f"{name}.schema.json"
    assert schema_path.exists(), f"Missing exported Zod schema: {schema_path}"
    zod_schema = json.loads(schema_path.read_text(encoding="utf-8"))
    zod_props = set(zod_schema.get("properties", {}).keys())
    pydantic_props = set(model_cls.model_fields.keys())
    assert pydantic_props == zod_props, (
        f"Field drift detected in {name}: "
        f"only_in_zod={zod_props - pydantic_props}, "
        f"only_in_pydantic={pydantic_props - zod_props}"
    )


def test_typed_action_params_rejects_shell_and_validates_against_zod_schema() -> None:
    adapter = TypeAdapter(TypedActionParams)
    valid = {"type": "rollback", "params": {"service": "checkout", "targetSha": "1a2b3c4d"}}
    parsed = adapter.validate_python(valid)
    assert parsed.type == "rollback"

    zod_schema = json.loads((SCHEMA_DIR / "TypedActionParams.schema.json").read_text("utf-8"))
    jsonschema.validate(instance=valid, schema=zod_schema)

    with pytest.raises(ValidationError):
        adapter.validate_python({"type": "shell", "params": {"cmd": "ls"}})

    with pytest.raises(ValidationError):
        adapter.validate_python(
            {"type": "restart", "params": {"service": "checkout", "reason": "x", "extra": 1}}
        )
