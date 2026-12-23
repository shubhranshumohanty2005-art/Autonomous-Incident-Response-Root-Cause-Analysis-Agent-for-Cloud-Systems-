#!/usr/bin/env bash
set -euo pipefail
BASE_URL="${DEMO_CONTROL_CHECKOUT_URL:-http://127.0.0.1:8102}"
BASE_URL="${BASE_URL%/}"
CURL_ARGS=(-fsS -X POST -H "Content-Type: application/json")
if [[ -n "${DEMO_CONTROL_TOKEN:-}" ]]; then
  CURL_ARGS+=(-H "X-Demo-Control-Token: ${DEMO_CONTROL_TOKEN}")
fi
curl "${CURL_ARGS[@]}" \
  -d '{"targetSha":"1a2b3c4d5e6f"}' \
  "${BASE_URL}/_control/rollback"
echo
