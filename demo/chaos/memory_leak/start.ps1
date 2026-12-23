$ErrorActionPreference = 'Stop'
$baseUrl = if ($env:DEMO_CONTROL_PAYMENT_URL) { $env:DEMO_CONTROL_PAYMENT_URL.TrimEnd('/') } else { 'http://127.0.0.1:8103' }
$headers = @{ 'Content-Type' = 'application/json' }
if ($env:DEMO_CONTROL_TOKEN) {
  $headers['X-Demo-Control-Token'] = $env:DEMO_CONTROL_TOKEN
}
$body = @{ mode = 'memory_leak'; enabled = $true; targetMb = 90; stepMb = 4; intervalMs = 1500 } | ConvertTo-Json
$resp = Invoke-RestMethod -Method Post -Uri "$baseUrl/_control/chaos" -Headers $headers -Body $body
Write-Output ($resp | ConvertTo-Json -Depth 6)
