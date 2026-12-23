$ErrorActionPreference = 'Stop'
$baseUrl = if ($env:DEMO_CONTROL_CATALOG_URL) { $env:DEMO_CONTROL_CATALOG_URL.TrimEnd('/') } else { 'http://127.0.0.1:8101' }
$headers = @{ 'Content-Type' = 'application/json' }
if ($env:DEMO_CONTROL_TOKEN) {
  $headers['X-Demo-Control-Token'] = $env:DEMO_CONTROL_TOKEN
}
$body = @{ mode = 'db_slowdown'; enabled = $true; latencyMs = 1100 } | ConvertTo-Json
$resp = Invoke-RestMethod -Method Post -Uri "$baseUrl/_control/chaos" -Headers $headers -Body $body
Write-Output ($resp | ConvertTo-Json -Depth 6)
