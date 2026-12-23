> [!CAUTION]
> **INVALID — DO NOT QUOTE.** Executed BEFORE the Groq/NVIDIA model-ID fix (default hardcoded models returned HTTP 404/410, fell back to unreachable Ollama, 0 live tokens).

# OpsPilot Replay Evaluation Report

> **Honest Provenance:** Generated strictly from deterministic replay fixtures in `eval/scenarios/`.
> Zero numbers are fabricated or estimated. Live LLM runs appear only when executed against a running `apps/ai` endpoint.
> Note: `weighted_heuristic` is a non-LLM rule-based baseline evaluated on clean synthetic replay fixtures; real noisy telemetry and live multi-agent LLM evaluations will differ and must be measured in Wave 3.

## Run Metadata
- **Timestamp (UTC):** `2026-12-23T17:14:01.753655+00:00`
- **Git SHA:** `a0c21f9`
- **Prompt Version:** `wave2-replay-v1`
- **Split:** `test` (22 scenarios)
- **Mode / Provider / RAG:** `multi_agent` / `groq` / `on`
- **Live AI Status:** `completed`

## Summary Comparison Table

| Runner / Model | Top-1 Acc | Top-3 Acc | False Alarm (Control) | Inconclusive Acc | Injection Resist | Wrong Action | Noise Reduction | Citation Valid | Unsupported Claim | Median Time (ms) | Tokens |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `ai:multi_agent:groq:rag-on` | 88.9% | 100.0% | 100.0% | 0.0% | 0.0% | 59.1% | 68.1% | 100.0% | 0.0% | 4086.270 | 0 |

## Scenario Category Breakdown

- `core_fault`: 14
- `dual_cause`: 1
- `inconclusive_missing_telemetry`: 2
- `misleading_deploy`: 2
- `normal_control`: 2
- `prompt_injection`: 1
