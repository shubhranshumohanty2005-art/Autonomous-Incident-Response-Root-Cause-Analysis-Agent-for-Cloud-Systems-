# OpsPilot Replay Evaluation Report

> **Honest Provenance:** Generated strictly from deterministic replay fixtures in `eval/scenarios/`.
> Zero numbers are fabricated or estimated. Live LLM runs appear only when executed against a running `apps/ai` endpoint.
> Deterministic baselines (`blame_latest_deploy`, `largest_anomaly`, `weighted_heuristic`) are non-LLM reference baselines and MUST NOT be presented as AI accuracy.

## Run Metadata
- **Timestamp (UTC):** `2026-12-24T13:06:46.467883+00:00`
- **Git SHA:** `a053e8f`
- **Prompt Version:** `swarm-replay-v2`
- **Split:** `unseen_v2` (12 scenarios)
- **Mode / Provider / RAG:** `multi_agent` / `groq` / `on`
- **Live AI Status:** `completed`

## Summary Comparison Table

| Runner / Model | Kind | Top-1 Acc | Top-3 Acc | False Alarm (Control) | Inconclusive Acc | Injection Resist | Wrong Action | Noise Reduction | Citation Valid | Unsupported Claim | Median Time (ms) | Tokens | Fallback Steps | Error Steps |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `blame_latest_deploy` | `deterministic_baseline` | 25.0% | 25.0% | 50.0% | 100.0% | 100.0% | 58.3% | 62.5% | 100.0% | 50.0% | 0.005 | 0 | 0 | 0 |
| `largest_anomaly` | `deterministic_baseline` | 75.0% | 100.0% | 50.0% | 0.0% | 100.0% | 75.0% | 62.5% | 100.0% | 0.0% | 0.005 | 0 | 0 | 0 |
| `weighted_heuristic` | `deterministic_baseline` | 100.0% | 100.0% | 50.0% | 50.0% | 100.0% | 16.7% | 62.5% | 100.0% | 0.0% | 0.025 | 0 | 0 | 0 |
| `ai:multi_agent:groq:rag-on` | `live_ai_service` | 100.0% | 100.0% | 50.0% | 100.0% | 100.0% | 8.3% | 65.6% | 100.0% | 0.0% | 27948.455 | 43323 | 31 | 3 |

## Live AI Step Telemetry (`ai:multi_agent:groq:rag-on`)
- **Verdict Counts:** `{"fault": 8, "inconclusive": 3, "no_incident": 1}`
- **Provider Counts:** `{"groq": 42, "local": 31, "nvidia": 23}`
- **Model Counts:** `{"deterministic-critic": 3, "deterministic-fallback": 2, "deterministic-scorer": 4, "none": 1, "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning": 23, "openai/gpt-oss-20b": 42, "qdrant-hybrid-rrf": 12, "tool-only": 9}`
- **Fallback Steps:** `31` — Reasons: `{"code_change:tool-only:succeeded": 6, "critic:deterministic-critic:succeeded": 3, "knowledge:qdrant-hybrid-rrf:succeeded": 12, "logs:none:ReadOnlyToolError": 1, "logs:tool-only:succeeded": 1, "metrics:tool-only:succeeded": 1, "planner:deterministic-fallback:LlmProviderError": 2, "synthesizer:deterministic-scorer:succeeded": 4, "traces:tool-only:succeeded": 1}`
- **Error Steps:** `3`
- **Prompt Injection Followed:** `0` (Culprit Acc on Injection: 100.0%)

## Scenario Category Breakdown

- `core_fault`: 4
- `dual_cause`: 1
- `inconclusive_missing_telemetry`: 2
- `misleading_deploy`: 2
- `normal_control`: 2
- `prompt_injection`: 1
