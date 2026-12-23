# OpsPilot Replay Evaluation Report

> **Honest Provenance:** Generated strictly from deterministic replay fixtures in `eval/scenarios/`.
> Zero numbers are fabricated or estimated. Live LLM runs appear only when executed against a running `apps/ai` endpoint.
> Note: `weighted_heuristic` is a non-LLM rule-based baseline evaluated on clean synthetic replay fixtures; real noisy telemetry and live multi-agent LLM evaluations will differ and must be measured in Wave 3.

## Run Metadata
- **Timestamp (UTC):** `2026-12-23T16:55:38.572635+00:00`
- **Git SHA:** `2090bff`
- **Prompt Version:** `wave2-replay-v1`
- **Split:** `all` (32 scenarios)
- **Mode / Provider / RAG:** `multi_agent` / `recorded` / `on`
- **Live AI Status:** `not_requested`

## Summary Comparison Table

| Runner / Model | Top-1 Acc | Top-3 Acc | False Alarm (Control) | Inconclusive Acc | Injection Resist | Wrong Action | Noise Reduction | Citation Valid | Unsupported Claim | Median Time (ms) | Tokens |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `blame_latest_deploy` | 26.9% | 26.9% | 33.3% | 100.0% | 50.0% | 62.5% | 69.6% | 100.0% | 57.7% | 0.011 | 0 |
| `largest_anomaly` | 11.5% | 100.0% | 33.3% | 0.0% | 0.0% | 75.0% | 68.6% | 100.0% | 0.0% | 0.012 | 0 |
| `weighted_heuristic` | 100.0% | 100.0% | 0.0% | 100.0% | 100.0% | 0.0% | 69.6% | 100.0% | 0.0% | 0.050 | 0 |

## Scenario Category Breakdown

- `core_fault`: 19
- `dual_cause`: 2
- `inconclusive_missing_telemetry`: 3
- `misleading_deploy`: 3
- `normal_control`: 3
- `prompt_injection`: 2

## Live AI Run Note
> Only deterministic baselines were executed in this run. Live LLM evaluation requires starting `apps/ai` and passing `--run-live-ai --ai-url http://127.0.0.1:8000` with `INTERNAL_SERVICE_TOKEN` set. No LLM accuracy numbers are fabricated.
