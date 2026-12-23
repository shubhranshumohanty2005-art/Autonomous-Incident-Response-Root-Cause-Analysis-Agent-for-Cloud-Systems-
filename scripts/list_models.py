#!/usr/bin/env python3
"""Safely query available LLM models from Groq, NVIDIA NIM, and local Ollama.

Security guarantee: API keys are read strictly from environment variables and are
NEVER printed, logged, or included in error messages.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from typing import Any

import httpx


def _fetch_openai_models(base_url: str, api_key: str, *, timeout: float) -> list[str]:
    url = f"{base_url.rstrip('/')}/models"
    headers = {"Authorization": f"Bearer {api_key.strip()}"}
    with httpx.Client(timeout=timeout) as client:
        resp = client.get(url, headers=headers)
        resp.raise_for_status()
        payload = resp.json()
    items = payload.get("data") or []
    return sorted(str(item["id"]) for item in items if isinstance(item, dict) and "id" in item)


def _fetch_ollama_models(base_url: str, *, timeout: float) -> list[str]:
    url = f"{base_url.rstrip('/')}/api/tags"
    with httpx.Client(timeout=timeout) as client:
        resp = client.get(url)
        resp.raise_for_status()
        payload = resp.json()
    items = payload.get("models") or []
    return sorted(
        str(item["name"]) for item in items if isinstance(item, dict) and "name" in item
    )


def list_models(
    providers: list[str],
    *,
    timeout: float = 10.0,
) -> dict[str, dict[str, Any]]:
    """Query configured providers and return model IDs without leaking credentials."""
    results: dict[str, dict[str, Any]] = {}
    for provider in providers:
        if provider == "ollama":
            base_url = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434")
            try:
                models = _fetch_ollama_models(base_url, timeout=timeout)
                results[provider] = {"status": "ok", "count": len(models), "models": models}
            except httpx.HTTPError as exc:
                results[provider] = {"status": "error", "error": type(exc).__name__, "models": []}
        elif provider == "groq":
            api_key = os.getenv("GROQ_API_KEY", "").strip()
            if not api_key:
                results[provider] = {"status": "unconfigured", "models": []}
                continue
            base_url = os.getenv("GROQ_BASE_URL", "https://api.groq.com/openai/v1")
            try:
                models = _fetch_openai_models(base_url, api_key, timeout=timeout)
                results[provider] = {"status": "ok", "count": len(models), "models": models}
            except httpx.HTTPError as exc:
                code = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
                results[provider] = {
                    "status": "error",
                    "error": f"HTTP {code}" if code else type(exc).__name__,
                    "models": [],
                }
        elif provider == "nvidia":
            api_key = os.getenv("NVIDIA_API_KEY", "").strip()
            if not api_key:
                results[provider] = {"status": "unconfigured", "models": []}
                continue
            base_url = os.getenv("NVIDIA_BASE_URL", "https://integrate.api.nvidia.com/v1")
            try:
                models = _fetch_openai_models(base_url, api_key, timeout=timeout)
                results[provider] = {"status": "ok", "count": len(models), "models": models}
            except httpx.HTTPError as exc:
                code = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
                results[provider] = {
                    "status": "error",
                    "error": f"HTTP {code}" if code else type(exc).__name__,
                    "models": [],
                }
    return results


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="List available models without printing API keys")
    parser.add_argument(
        "--provider",
        choices=["all", "ollama", "groq", "nvidia"],
        default="all",
        help="Provider to query (default: all)",
    )
    parser.add_argument("--timeout", type=float, default=10.0, help="HTTP timeout in seconds")
    parser.add_argument("--json", action="store_true", help="Emit JSON output")
    args = parser.parse_args(argv)

    providers = ["ollama", "groq", "nvidia"] if args.provider == "all" else [args.provider]
    results = list_models(providers, timeout=args.timeout)

    if args.json:
        print(json.dumps(results, indent=2))
        return 0

    for name, info in results.items():
        status_str = info["status"]
        if status_str == "ok":
            print(f"[{name}] ok ({info['count']} models):")
            for model_id in info["models"][:25]:
                print(f"  - {model_id}")
            if info["count"] > 25:
                print(f"  ... ({info['count'] - 25} more)")
        elif status_str == "unconfigured":
            print(f"[{name}] skipped (API key env var not set)")
        else:
            print(f"[{name}] error ({info.get('error', 'unknown')})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
