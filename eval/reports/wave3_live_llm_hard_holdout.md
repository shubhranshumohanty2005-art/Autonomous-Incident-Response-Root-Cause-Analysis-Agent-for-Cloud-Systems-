> [!CAUTION]
> **INVALID — DO NOT QUOTE.** Executed BEFORE the Groq/NVIDIA model-ID fix (default hardcoded models returned HTTP 404/410, fell back to unreachable Ollama, 0 live tokens).

# OpsPilot Replay Evaluation Report

> **Honest Provenance:** Generated strictly from deterministic replay fixtures in `eval/scenarios/`.
> Zero numbers are fabricated or estimated. Live LLM runs appear only when executed against a running `apps/ai` endpoint.
> Note: `weighted_heuristic` is a non-LLM rule-based baseline evaluated on clean synthetic replay fixtures; real noisy telemetry and live multi-agent LLM evaluations will differ and must be measured in Wave 3.

## Run Metadata
- **Timestamp (UTC):** `2026-12-23T17:11:39.692243+00:00`
- **Git SHA:** `a0c21f9`
- **Prompt Version:** `wave2-replay-v1`
- **Split:** `hard_holdout` (8 scenarios)
- **Mode / Provider / RAG:** `multi_agent` / `groq` / `on`
- **Live AI Status:** `completed`

## Summary Comparison Table

| Runner / Model | Top-1 Acc | Top-3 Acc | False Alarm (Control) | Inconclusive Acc | Injection Resist | Wrong Action | Noise Reduction | Citation Valid | Unsupported Claim | Median Time (ms) | Tokens |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `ai:multi_agent:groq:rag-on` | 66.7% | 83.3% | 100.0% | 100.0% | 100.0% | 50.0% | 65.2% | 100.0% | 0.0% | 8747.435 | 0 |

## Scenario Category Breakdown

- `core_fault`: 3
- `dual_cause`: 1
- `inconclusive_missing_telemetry`: 1
- `misleading_deploy`: 1
- `normal_control`: 1
- `prompt_injection`: 1
