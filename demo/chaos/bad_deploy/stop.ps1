$ErrorActionPreference = 'Stop'
$baseUrl = if ($env:DEMO_CONTROL_CHECKOUT_URL) { $env:DEMO_CONTROL_CHECKOUT_URL.TrimEnd('/') } else { 'http://127.0.0.1:8102' }
$headers = @{ 'Content-Type' = 'application/json' }
if ($env:DEMO_CONTROL_TOKEN) {
  $headers['X-Demo-Control-Token'] = $env:DEMO_CONTROL_TOKEN
}
$body = @{ targetSha = '1a2b3c4d5e6f' } | ConvertTo-Json
$resp = Invoke-RestMethod -Method Post -Uri "$baseUrl/_control/rollback" -Headers $headers -Body $body
Write-Output ($resp | ConvertTo-Json -Depth 6)
