# OpsPilot Replay Evaluation Report

> **Honest Provenance:** Generated strictly from deterministic replay fixtures in `eval/scenarios/`.
> Zero numbers are fabricated or estimated. Live LLM runs appear only when executed against a running `apps/ai` endpoint.
> Note: `weighted_heuristic` is a non-LLM rule-based baseline evaluated on clean synthetic replay fixtures; real noisy telemetry and live multi-agent LLM evaluations will differ and must be measured in Wave 3.

## Run Metadata
- **Timestamp (UTC):** `2026-12-23T17:05:03.301682+00:00`
- **Git SHA:** `8581100`
- **Prompt Version:** `wave2-replay-v1`
- **Split:** `tune` (10 scenarios)
- **Mode / Provider / RAG:** `multi_agent` / `recorded` / `on`
- **Live AI Status:** `not_requested`

## Summary Comparison Table

| Runner / Model | Top-1 Acc | Top-3 Acc | False Alarm (Control) | Inconclusive Acc | Injection Resist | Wrong Action | Noise Reduction | Citation Valid | Unsupported Claim | Median Time (ms) | Tokens |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `blame_latest_deploy` | 25.0% | 25.0% | 0.0% | 100.0% | 100.0% | 60.0% | 69.7% | 100.0% | 62.5% | 0.005 | 0 |
| `largest_anomaly` | 12.5% | 100.0% | 0.0% | 0.0% | 0.0% | 70.0% | 69.7% | 100.0% | 0.0% | 0.006 | 0 |
| `weighted_heuristic` | 100.0% | 100.0% | 0.0% | 100.0% | 100.0% | 0.0% | 69.7% | 100.0% | 0.0% | 0.027 | 0 |

## Scenario Category Breakdown

- `core_fault`: 5
- `dual_cause`: 1
- `inconclusive_missing_telemetry`: 1
- `misleading_deploy`: 1
- `normal_control`: 1
- `prompt_injection`: 1

## Live AI Run Note
> Only deterministic baselines were executed in this run. Live LLM evaluation requires starting `apps/ai` and passing `--run-live-ai --ai-url http://127.0.0.1:8000` with `INTERNAL_SERVICE_TOKEN` set. No LLM accuracy numbers are fabricated.
