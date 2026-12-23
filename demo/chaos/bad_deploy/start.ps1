$ErrorActionPreference = 'Stop'
$baseUrl = if ($env:DEMO_CONTROL_CHECKOUT_URL) { $env:DEMO_CONTROL_CHECKOUT_URL.TrimEnd('/') } else { 'http://127.0.0.1:8102' }
$headers = @{ 'Content-Type' = 'application/json' }
if ($env:DEMO_CONTROL_TOKEN) {
  $headers['X-Demo-Control-Token'] = $env:DEMO_CONTROL_TOKEN
}
$body = @{
  mode = 'bad_deploy'
  enabled = $true
  commitSha = '9f8e7d6c5b4a'
  previousSha = '1a2b3c4d5e6f'
  version = 'v1.4.2-bad'
  upstreamTimeoutMs = 50
} | ConvertTo-Json
$resp = Invoke-RestMethod -Method Post -Uri "$baseUrl/_control/chaos" -Headers $headers -Body $body
Write-Output ($resp | ConvertTo-Json -Depth 6)
