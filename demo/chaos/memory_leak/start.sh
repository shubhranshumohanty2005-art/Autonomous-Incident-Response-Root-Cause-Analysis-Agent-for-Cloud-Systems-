#!/usr/bin/env bash
set -euo pipefail
BASE_URL="${DEMO_CONTROL_PAYMENT_URL:-http://127.0.0.1:8103}"
BASE_URL="${BASE_URL%/}"
CURL_ARGS=(-fsS -X POST -H "Content-Type: application/json")
if [[ -n "${DEMO_CONTROL_TOKEN:-}" ]]; then
  CURL_ARGS+=(-H "X-Demo-Control-Token: ${DEMO_CONTROL_TOKEN}")
fi
curl "${CURL_ARGS[@]}" \
  -d '{"mode":"memory_leak","enabled":true,"targetMb":90,"stepMb":4,"intervalMs":1500}' \
  "${BASE_URL}/_control/chaos"
echo
