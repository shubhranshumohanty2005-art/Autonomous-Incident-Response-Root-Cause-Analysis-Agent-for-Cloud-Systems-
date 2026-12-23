param(
  [int]$MaxChaosSeconds = $(if ($env:MAX_CHAOS_SECONDS) { [int]$env:MAX_CHAOS_SECONDS } else { 300 })
)
$ErrorActionPreference = 'Stop'

if ($env:OPSPILOT_DEMO_ONLY -ne '1') {
  Write-Error 'Refusing to inject chaos: set OPSPILOT_DEMO_ONLY=1 to confirm this targets the local OpsPilot demo stack only.'
  exit 1
}
if ($MaxChaosSeconds -lt 0) {
  Write-Error 'MAX_CHAOS_SECONDS must be a non-negative integer.'
  exit 1
}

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

if ($MaxChaosSeconds -gt 0) {
  $env:_OPSPILOT_REVERT_URL = "$baseUrl/_control/chaos"
  $env:_OPSPILOT_REVERT_MODE = 'bad_deploy'
  $env:_OPSPILOT_REVERT_SECONDS = "$MaxChaosSeconds"
  $revertCmd = @'
Start-Sleep -Seconds ([int]$env:_OPSPILOT_REVERT_SECONDS)
$h = @{ 'Content-Type' = 'application/json' }
if ($env:DEMO_CONTROL_TOKEN) { $h['X-Demo-Control-Token'] = $env:DEMO_CONTROL_TOKEN }
$b = @{ mode = $env:_OPSPILOT_REVERT_MODE; enabled = $false } | ConvertTo-Json
try { Invoke-RestMethod -Method Post -Uri $env:_OPSPILOT_REVERT_URL -Headers $h -Body $b | Out-Null } catch {}
'@
  $proc = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-NonInteractive', '-Command', $revertCmd) -WindowStyle Hidden -PassThru
  Write-Output "Auto-revert scheduled in ${MaxChaosSeconds}s (PID $($proc.Id)). Run stop.ps1 to revert earlier."
}
