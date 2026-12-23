"""OpsPilot AI Service FastAPI entrypoint (Wave 0 skeleton)."""

from datetime import UTC, datetime
from typing import Any

from fastapi import FastAPI

app = FastAPI(
    title="OpsPilot AI Service",
    version="0.1.0",
    description="Internal ML, RAG, and LangGraph multi-agent service for OpsPilot.",
)


@app.get("/health/live")
def health_live() -> dict[str, Any]:
    return {
        "status": "ok",
        "service": "opspilot-ai",
        "version": "0.1.0",
        "timestamp": datetime.now(UTC).isoformat(),
    }


@app.get("/health/ready")
def health_ready() -> dict[str, Any]:
    return {
        "status": "ok",
        "service": "opspilot-ai",
        "version": "0.1.0",
        "timestamp": datetime.now(UTC).isoformat(),
        "checks": {
            "schemas": "up",
            "llm_mode": "up",
        },
    }
