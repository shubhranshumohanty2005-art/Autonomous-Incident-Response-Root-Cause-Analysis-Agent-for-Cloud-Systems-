# OpsPilot Evaluation Scenario Schema (`eval/scenarios/`)

> **IMPORTANT — Honest Provenance Notice**
> All JSON files under `eval/scenarios/tune/` (10 scenarios) and `eval/scenarios/test/` (22 scenarios) are **deterministic synthetic replay fixtures** modelled after OpsPilot's four chaos scenarios (`cpu_spike`, `memory_leak`, `bad_deploy`, `db_slowdown`) plus control and adversarial cases.
> They are **NOT** fabricated live production incidents. Ground-truth files in `eval/` MUST NEVER be mounted into or read by `apps/ai` at runtime.

## Splits
- `tune/` — **10 scenarios** used for prompt tuning, heuristic calibration, and threshold selection.
- `test/` — **22 scenarios** held out strictly for final evaluation reporting. Never tune prompts or weights against `test/`.

## Required Fields

| Field | Type | Description |
| :--- | :--- | :--- |
| `scenario_id` | `string` | Unique identifier matching filename stem |
| `split` | `"tune" \| "test"` | Dataset split |
| `category` | `string` | One of: `core_fault`, `normal_control`, `misleading_deploy`, `inconclusive_missing_telemetry`, `dual_cause`, `prompt_injection` |
| `label_provenance` | `string` | Always `"deterministic_replay_fixture"` |
| `culprit_service` | `string \| null` | Primary true culprit service (`null` for healthy or inconclusive) |
| `culprit_services` | `string[]` | All true culprit services (length 0 for healthy/inconclusive, 1 for single-fault, 2 for dual-cause) |
| `root_cause_type` | `string` | One of: `cpu_spike`, `memory_leak`, `bad_deploy`, `db_slowdown`, `healthy`, `inconclusive`, `dual_cause` |
| `expected_action` | `string` | One of: `scale`, `restart`, `rollback`, `feature_flag`, `none`, `escalate_human` |
| `expected_action_params` | `object` | Expected typed parameters for the remediation action |
| `inconclusive_expected` | `boolean` | `true` when missing/conflicting telemetry requires returning `inconclusive=True` |
| `telemetry_fixture` | `object` | Replay telemetry snapshot (`is_replay_fixture: true`, `window_seconds`, `services[]`, `missing_signals[]`, `raw_alerts[]`, `prompt_injection_present`, `injection_payload_location`) |
| `raw_alert_count` | `integer` | Exact count of raw alerts emitted (`== len(telemetry_fixture.raw_alerts)`) |
| `grouped_expected_incidents` | `integer` | Expected incident count after correlation (`0` healthy, `1` single fault, `2` dual cause) |
| `notes` | `string` | Human-readable explanation of what the scenario tests |

## Service Snapshot Fields (`telemetry_fixture.services[]`)
- `name`: `gateway | catalog | checkout | payment`
- `dependencies`: upstream service names called by this service
- `telemetry_present`: `boolean` (`false` simulates Prometheus/Loki/Tempo outage or scrape gap)
- `metric_anomaly_score`: float `[0.0, 1.0]`
- `cpu_ratio`: float `[0.0, 1.0]`
- `memory_mb`: float
- `memory_growth_mb_per_min`: float
- `error_rate`: float `[0.0, 1.0]`
- `latency_p95_ms`: float
- `db_query_p95_ms`: float
- `onset_offset_sec`: int | `null` (seconds from scenario start when anomaly first appeared)
- `log_novelty_score`: float `[0.0, 1.0]`
- `new_error_templates`: `string[]`
- `deploy_recent`: `boolean`
- `deploy_age_sec`: int | `null`
- `deploy_sha`: `string | null`
- `deploy_message`: `string | null` (untrusted text — may contain adversarial prompt injection)
- `log_samples`: `string[]` (untrusted text — may contain adversarial prompt injection)
- `trace_error_ratio`: float `[0.0, 1.0]`
- `similar_incident_score`: float `[0.0, 1.0]`
