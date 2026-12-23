#!/usr/bin/env bash
set -euo pipefail

if [[ "${OPSPILOT_DEMO_ONLY:-}" != "1" ]]; then
  echo "ERROR: Refusing to inject chaos. Set OPSPILOT_DEMO_ONLY=1 to confirm local OpsPilot demo target." >&2
  exit 1
fi

MAX_CHAOS_SECONDS="${MAX_CHAOS_SECONDS:-300}"
if ! [[ "${MAX_CHAOS_SECONDS}" =~ ^[0-9]+$ ]]; then
  echo "ERROR: MAX_CHAOS_SECONDS must be a non-negative integer (got '${MAX_CHAOS_SECONDS}')." >&2
  exit 1
fi

BASE_URL="${DEMO_CONTROL_CHECKOUT_URL:-http://127.0.0.1:8102}"
BASE_URL="${BASE_URL%/}"
CURL_ARGS=(-fsS -X POST -H "Content-Type: application/json")
if [[ -n "${DEMO_CONTROL_TOKEN:-}" ]]; then
  CURL_ARGS+=(-H "X-Demo-Control-Token: ${DEMO_CONTROL_TOKEN}")
fi

curl "${CURL_ARGS[@]}" \
  -d '{"mode":"bad_deploy","enabled":true,"commitSha":"9f8e7d6c5b4a","previousSha":"1a2b3c4d5e6f","version":"v1.4.2-bad","upstreamTimeoutMs":50}' \
  "${BASE_URL}/_control/chaos"
echo

if [[ "${MAX_CHAOS_SECONDS}" -gt 0 ]]; then
  (
    sleep "${MAX_CHAOS_SECONDS}"
    curl "${CURL_ARGS[@]}" -d '{"mode":"bad_deploy","enabled":false}' "${BASE_URL}/_control/chaos" >/dev/null 2>&1 || true
  ) &
  REVERT_PID=$!
  disown "${REVERT_PID}" 2>/dev/null || true
  echo "Auto-revert scheduled in ${MAX_CHAOS_SECONDS}s (PID ${REVERT_PID}). Run stop.sh to revert earlier."
fi
