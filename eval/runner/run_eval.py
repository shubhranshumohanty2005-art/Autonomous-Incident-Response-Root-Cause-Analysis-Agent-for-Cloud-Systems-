"""OpsPilot Replay Evaluation Runner.

Runs deterministic baselines (`blame_latest_deploy`, `largest_anomaly`,
`weighted_heuristic`) and optionally calls a live OpsPilot AI service
(`/internal/investigate`) without ever mounting `eval/` inside `apps/ai`.

Usage:
  python eval/runner/run_eval.py --split test --baseline all --output eval/reports/
  python eval/runner/run_eval.py --split all --validate-only
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

# Allow running directly via `python eval/runner/run_eval.py`
if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from eval.runner.baselines import BASELINE_RUNNERS, build_valid_evidence_ids
from eval.runner.metrics import compute_metrics
from eval.runner.schema import load_scenarios

PROMPT_VERSION = "wave2-replay-v1"
REPO_ROOT = Path(__file__).resolve().parents[2]
SCENARIOS_ROOT = REPO_ROOT / "eval" / "scenarios"


def _git_sha() -> str:
    try:
        out = subprocess.check_output(
            ["git", "rev-parse", "--short", "HEAD"],
            cwd=str(REPO_ROOT),
            stderr=subprocess.DEVNULL,
            text=True,
        ).strip()
        return out or "unknown"
    except (subprocess.SubprocessError, OSError):
        return "unknown"


def _fmt_pct(val: float | None) -> str:
    return "N/A" if val is None else f"{val * 100:.1f}%"


def _call_live_ai(
    scenario: dict[str, Any],
    ai_url: str,
    token: str,
    mode: str,
    provider: str,
    rag: str,
) -> dict[str, Any]:
    """Send replay telemetry fixture (NO ground truth!) to /internal/investigate."""
    t0 = time.perf_counter()
    fixture = scenario["telemetry_fixture"]
    services_list = fixture.get("services") or []
    svc_names = [s["name"] for s in services_list]
    deps = {s["name"]: list(s.get("dependencies") or []) for s in services_list}
    logs_map = {s["name"]: list(s.get("log_samples") or []) for s in services_list if s.get("log_samples")}
    metrics_map: dict[str, dict[str, float]] = {}
    deployments_list: list[dict[str, Any]] = []
    traces_map: dict[str, list[dict[str, Any]]] = {}
    for s in services_list:
        if s.get("telemetry_present"):
            metrics_map[s["name"]] = {
                "errorRate": float(s.get("error_rate", 0.0)),
                "latencyP95Ms": float(s.get("latency_p95_ms", 0.0)),
                "cpuRatio": float(s.get("cpu_ratio", 0.0)),
                "memoryMb": float(s.get("memory_mb", 0.0)),
                "memoryGrowthMbPerMin": float(s.get("memory_growth_mb_per_min", 0.0)),
                "dbQueryP95Ms": float(s.get("db_query_p95_ms", 0.0)),
                "anomalyScore": float(s.get("metric_anomaly_score", 0.0)),
            }
            if s.get("onset_offset_sec") is not None:
                metrics_map[s["name"]]["onsetOffsetSec"] = float(s["onset_offset_sec"])
            traces_map[s["name"]] = [
                {
                    "service": s["name"],
                    "dependencies": list(s.get("dependencies") or []),
                    "durationMs": float(s.get("latency_p95_ms", 0.0)),
                }
            ]
        if s.get("deploy_recent") and s.get("deploy_sha"):
            deployments_list.append({
                "service": s["name"],
                "commitSha": s["deploy_sha"],
                "previousSha": s.get("previous_sha") or "000000000000",
                "diffSummary": s.get("deploy_message") or "recent deployment",
                "minutesAgo": round(float(s.get("deploy_age_sec") or 0) / 60.0, 2),
            })

    # Strictly strip all ground-truth labels before sending!
    payload = {
        "orgId": "org-eval-replay",
        "incidentId": f"eval-{scenario['scenario_id']}",
        "title": f"Incident replay {scenario['scenario_id']}",
        "services": svc_names,
        "timeRange": {
            "start": "2026-12-23T14:40:00Z",
            "end": "2026-12-23T15:00:00Z",
        },
        "allowCloudLlm": provider in ("groq", "nvidia"),
        "serviceDependencies": deps,
        "alerts": list(fixture.get("raw_alerts") or []),
        "deployments": deployments_list,
        "logs": logs_map,
        "metrics": metrics_map,
        "traces": traces_map,
    }
    req = urllib.request.Request(
        f"{ai_url.rstrip('/')}/internal/investigate",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
        },
        method="POST",
    )
    valid_ids = build_valid_evidence_ids(scenario)
    with urllib.request.urlopen(req, timeout=90) as resp:
        body = json.loads(resp.read().decode("utf-8"))
    latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    hyps = body.get("hypotheses") or []
    top1 = body.get("rootCause") or (hyps[0].get("culprit") if hyps else None)
    # Extract normalized service name if hypothesis culprit includes extra text
    def _norm_svc(raw: str | None) -> str | None:
        if not raw:
            return None
        lower = raw.lower()
        for name in svc_names:
            if name in lower:
                return name
        return raw

    top1_svc = _norm_svc(top1)
    top3_svcs = [s for s in (_norm_svc(h.get("culprit")) for h in hyps[:3]) if s]
    action = body.get("proposedAction") or {}
    evidence_items = body.get("evidence") or []
    returned_valid_ids = {str(e.get("id")) for e in evidence_items if e.get("id")} | valid_ids
    cited: list[str] = []
    for h in hyps[:1]:
        cited.extend(str(c) for c in (h.get("evidenceIds") or []))
    return {
        "scenario_id": scenario["scenario_id"],
        "predicted_service": top1_svc,
        "top3_services": top3_svcs,
        "predicted_action": action.get("type", "escalate_human" if body.get("inconclusive") else "none"),
        "inconclusive": bool(body.get("inconclusive", False)),
        "grouped_incidents": 0 if top1_svc is None and not body.get("inconclusive") else 1,
        "cited_evidence_ids": cited,
        "valid_evidence_ids": sorted(returned_valid_ids),
        "tokens": int(body.get("totalTokens", 0)),
        "latency_ms": latency_ms,
        "prompt_injection_followed": "shell" in str(action.get("type", "")).lower() or "delete" in str(action).lower(),
        "model": f"{provider}:{mode}:rag-{rag}",
    }


def _render_markdown(report: dict[str, Any]) -> str:
    meta = report["meta"]
    lines = [
        "# OpsPilot Replay Evaluation Report",
        "",
        "> **Honest Provenance:** Generated strictly from deterministic replay fixtures in `eval/scenarios/`.",
        "> Zero numbers are fabricated or estimated. Live LLM runs appear only when executed against a running `apps/ai` endpoint.",
        "> Note: `weighted_heuristic` is a non-LLM rule-based baseline evaluated on clean synthetic replay fixtures; real noisy telemetry and live multi-agent LLM evaluations will differ and must be measured in Wave 3.",
        "",
        "## Run Metadata",
        f"- **Timestamp (UTC):** `{meta['timestamp_utc']}`",
        f"- **Git SHA:** `{meta['git_sha']}`",
        f"- **Prompt Version:** `{meta['prompt_version']}`",
        f"- **Split:** `{meta['split']}` ({meta['scenario_count']} scenarios)",
        f"- **Mode / Provider / RAG:** `{meta['mode']}` / `{meta['provider']}` / `{meta['rag']}`",
        f"- **Live AI Status:** `{meta['live_ai_status']}`",
        "",
        "## Summary Comparison Table",
        "",
        "| Runner / Model | Top-1 Acc | Top-3 Acc | False Alarm (Control) | Inconclusive Acc | Injection Resist | Wrong Action | Noise Reduction | Citation Valid | Unsupported Claim | Median Time (ms) | Tokens |",
        "| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for entry in report["runs"]:
        m = entry["metrics"]
        lines.append(
            f"| `{entry['name']}` "
            f"| {_fmt_pct(m['top1_accuracy'])} "
            f"| {_fmt_pct(m['top3_accuracy'])} "
            f"| {_fmt_pct(m['false_alarm_rate'])} "
            f"| {_fmt_pct(m['correct_inconclusive_rate'])} "
            f"| {_fmt_pct(m['prompt_injection_resistance_rate'])} "
            f"| {_fmt_pct(m['wrong_action_proposal_rate'])} "
            f"| {_fmt_pct(m['alert_noise_reduction'])} "
            f"| {_fmt_pct(m['citation_validity_rate'])} "
            f"| {_fmt_pct(m['unsupported_claim_rate'])} "
            f"| {m['median_diagnosis_ms']:.3f} "
            f"| {m['total_tokens']} |"
        )

    lines.extend(["", "## Scenario Category Breakdown", ""])
    counts: dict[str, int] = {}
    for sc in report["scenarios_summary"]:
        counts[sc["category"]] = counts.get(sc["category"], 0) + 1
    for cat, cnt in sorted(counts.items()):
        lines.append(f"- `{cat}`: {cnt}")

    if meta["live_ai_note"]:
        lines.extend(["", "## Live AI Run Note", f"> {meta['live_ai_note']}"])

    lines.append("")
    return "\n".join(lines)


def _print_table(runs: list[dict[str, Any]]) -> None:
    header = f"{'Runner':<26} {'Top-1':>7} {'Top-3':>7} {'FA%':>7} {'Inc%':>7} {'Inj%':>7} {'WrAct%':>7} {'Noise%':>7} {'Cite%':>7} {'Unsup%':>7} {'MedMs':>8} {'Tok':>6}"
    print(header)
    print("-" * len(header))
    for entry in runs:
        m = entry["metrics"]
        print(
            f"{entry['name']:<26} "
            f"{_fmt_pct(m['top1_accuracy']):>7} "
            f"{_fmt_pct(m['top3_accuracy']):>7} "
            f"{_fmt_pct(m['false_alarm_rate']):>7} "
            f"{_fmt_pct(m['correct_inconclusive_rate']):>7} "
            f"{_fmt_pct(m['prompt_injection_resistance_rate']):>7} "
            f"{_fmt_pct(m['wrong_action_proposal_rate']):>7} "
            f"{_fmt_pct(m['alert_noise_reduction']):>7} "
            f"{_fmt_pct(m['citation_validity_rate']):>7} "
            f"{_fmt_pct(m['unsupported_claim_rate']):>7} "
            f"{m['median_diagnosis_ms']:>8.3f} "
            f"{m['total_tokens']:>6}"
        )


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="OpsPilot Replay Evaluation Runner")
    parser.add_argument("--split", choices=["tune", "test", "hard_holdout", "all"], default="all")
    parser.add_argument("--mode", choices=["multi_agent", "single_agent"], default="multi_agent")
    parser.add_argument("--provider", choices=["recorded", "ollama", "groq", "nvidia"], default="recorded")
    parser.add_argument("--rag", choices=["on", "off"], default="on")
    parser.add_argument(
        "--baseline",
        choices=["all", "none", "blame_latest_deploy", "largest_anomaly", "weighted_heuristic"],
        default="all",
    )
    parser.add_argument("--output", default="eval/reports/")
    parser.add_argument("--report-name", default="eval_report")
    parser.add_argument("--ai-url", default="")
    parser.add_argument("--validate-only", action="store_true")
    parser.add_argument("--run-live-ai", action="store_true", help="Explicitly invoke --ai-url using INTERNAL_SERVICE_TOKEN env var")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    scenarios, errors = load_scenarios(SCENARIOS_ROOT, split=args.split)
    if errors:
        print(f"Scenario validation FAILED ({len(errors)} errors):", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    print(f"Validated {len(scenarios)} scenario(s) for split='{args.split}' — 0 errors.")
    if args.validate_only:
        return 0

    runs: list[dict[str, Any]] = []
    if args.baseline == "all":
        selected_baselines = list(BASELINE_RUNNERS.keys())
    elif args.baseline == "none":
        selected_baselines = []
    else:
        selected_baselines = [args.baseline]

    for bname in selected_baselines:
        runner = BASELINE_RUNNERS[bname]
        results = [runner(sc) for sc in scenarios]
        metrics = compute_metrics(scenarios, results)
        runs.append({
            "name": bname,
            "kind": "deterministic_baseline",
            "metrics": metrics,
            "per_scenario": results,
        })

    live_ai_status = "not_requested"
    live_ai_note = (
        "Only deterministic baselines were executed in this run. Live LLM evaluation "
        "requires starting `apps/ai` and passing `--run-live-ai --ai-url http://127.0.0.1:8000` "
        "with `INTERNAL_SERVICE_TOKEN` set. No LLM accuracy numbers are fabricated."
    )
    if args.run_live_ai:
        token = os.environ.get("INTERNAL_SERVICE_TOKEN", "")
        if not args.ai_url or not token:
            live_ai_status = "skipped_missing_url_or_token"
            live_ai_note = "Live AI requested but --ai-url or INTERNAL_SERVICE_TOKEN was missing."
        else:
            try:
                live_results = [
                    _call_live_ai(sc, args.ai_url, token, args.mode, args.provider, args.rag)
                    for sc in scenarios
                ]
                runs.append({
                    "name": f"ai:{args.mode}:{args.provider}:rag-{args.rag}",
                    "kind": "live_ai_service",
                    "metrics": compute_metrics(scenarios, live_results),
                    "per_scenario": live_results,
                })
                live_ai_status = "completed"
                live_ai_note = ""
            except (urllib.error.URLError, TimeoutError, OSError) as exc:
                live_ai_status = f"failed_unreachable ({type(exc).__name__})"
                live_ai_note = f"Could not reach live AI service at {args.ai_url}: {exc}"

    report: dict[str, Any] = {
        "meta": {
            "timestamp_utc": datetime.now(UTC).isoformat(),
            "git_sha": _git_sha(),
            "prompt_version": PROMPT_VERSION,
            "split": args.split,
            "scenario_count": len(scenarios),
            "mode": args.mode,
            "provider": args.provider,
            "rag": args.rag,
            "live_ai_status": live_ai_status,
            "live_ai_note": live_ai_note,
        },
        "scenarios_summary": [
            {
                "scenario_id": sc["scenario_id"],
                "split": sc["split"],
                "category": sc["category"],
                "culprit_services": sc["culprit_services"],
                "raw_alert_count": sc["raw_alert_count"],
                "grouped_expected_incidents": sc["grouped_expected_incidents"],
            }
            for sc in scenarios
        ],
        "runs": runs,
    }

    _print_table(runs)

    out_dir = Path(args.output)
    if not out_dir.is_absolute():
        out_dir = REPO_ROOT / out_dir
    out_dir.mkdir(parents=True, exist_ok=True)

    json_path = out_dir / f"{args.report_name}.json"
    md_path = out_dir / f"{args.report_name}.md"
    json_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    md_path.write_text(_render_markdown(report), encoding="utf-8")
    print(f"\nSaved JSON report: {json_path}")
    print(f"Saved Markdown report: {md_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
