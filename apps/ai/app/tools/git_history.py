"""Read-only git history & redacted commit-diff inspection tool."""

from __future__ import annotations

import subprocess
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from app.guardrails.redactor import redact_text

from .base import (
    ReadOnlyToolError,
    ToolContext,
    ToolResult,
    build_safe_tool_result,
    validate_commit_sha,
    validate_service_name,
)


class GitHistoryReadTool:
    """Strictly read-only commit history / diff reader (no checkout, push, or shell=True)."""

    def __init__(
        self,
        *,
        repo_path: str | Path | None = None,
        fixture_deploys: Mapping[str, Sequence[dict[str, Any]]] | None = None,
    ) -> None:
        self._repo_path = Path(repo_path).resolve() if repo_path else None
        self._fixture_deploys = {k: list(v) for k, v in (fixture_deploys or {}).items()}

    def recent_changes(
        self,
        ctx: ToolContext,
        *,
        service: str,
        commit_sha: str | None = None,
        limit: int = 5,
    ) -> ToolResult:
        safe_svc = validate_service_name(service)
        safe_sha = validate_commit_sha(commit_sha) if commit_sha else None
        safe_limit = max(1, min(limit, 20))
        query_desc = f"git_history:{safe_svc}" + (f"@{safe_sha}" if safe_sha else "")

        items: list[dict[str, Any]] = []
        diff_lines: list[str] = []

        if safe_svc in self._fixture_deploys:
            for dep in self._fixture_deploys[safe_svc][:safe_limit]:
                redacted_diff = redact_text(
                    str(dep.get("diffSummary", "")),
                    ctx.custom_redaction_patterns,
                ).text
                sha = str(dep.get("commitSha", ""))
                author = redact_text(
                    str(dep.get("author", "unknown")),
                    ctx.custom_redaction_patterns,
                ).text
                items.append(
                    {
                        "service": safe_svc,
                        "commitSha": sha,
                        "author": author,
                        "diffSummary": redacted_diff,
                        "deployedAt": str(dep.get("deployedAt", "")),
                    }
                )
                diff_lines.append(f"{sha} ({author}): {redacted_diff}")
        elif self._repo_path and self._repo_path.exists():
            cmd = (
                ["git", "-C", str(self._repo_path), "show", "--stat", "--patch", safe_sha]
                if safe_sha
                else [
                    "git",
                    "-C",
                    str(self._repo_path),
                    "log",
                    f"-n{safe_limit}",
                    "--stat",
                    "--pretty=format:%H %an %aI %s",
                ]
            )
            try:
                proc = subprocess.run(  # noqa: S603
                    cmd,
                    capture_output=True,
                    text=True,
                    timeout=10,
                    check=False,
                    shell=False,
                )
            except (OSError, subprocess.SubprocessError) as exc:
                raise ReadOnlyToolError(f"git read failed: {type(exc).__name__}") from exc
            if proc.returncode != 0:
                raise ReadOnlyToolError("git read command returned non-zero exit status")
            redacted = redact_text(proc.stdout, ctx.custom_redaction_patterns).text
            diff_lines.append(redacted)
            items.append(
                {"service": safe_svc, "commitSha": safe_sha or "HEAD", "raw": redacted[:500]}
            )

        text = "\n".join(diff_lines) if diff_lines else f"[no recent changes for {safe_svc}]"
        return build_safe_tool_result(
            tool="git_history.recent_changes",
            query=query_desc,
            source=f"git/{safe_svc}",
            kind="git_diff",
            text=text,
            summary=f"Inspected {len(items)} recent code change(s) for {safe_svc}",
            ctx=ctx,
            raw_items=items,
        )
