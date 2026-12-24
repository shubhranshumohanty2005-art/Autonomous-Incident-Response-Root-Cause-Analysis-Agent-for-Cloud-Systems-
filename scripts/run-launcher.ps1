<#
.SYNOPSIS
  OpsPilot Windows launcher invoked by run.bat and stop.bat.
  Handles paths with spaces and "&", requires zero bash/WSL/make,
  uses ONE canonical URL (http://localhost:5173) matching Firebase Authorized Domains
  and SameSite=Strict cookie origin with http://localhost:4000,
  starts EVERY required service (API, AI in Docker with real embeddings, executor, HMAC relay, web),
  never overwrites an existing .env, and never prints secrets.
#>
param(
  [ValidateSet('core', 'demo', 'full', 'stop')]
  [string]$Mode = 'core'
)

$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location -LiteralPath $RepoRoot

$CanonicalWebUrl = 'http://localhost:5173'
$CanonicalApiUrl = 'http://localhost:4000'
$CanonicalAiUrl = 'http://localhost:8000'
$CanonicalExecutorUrl = 'http://localhost:4012'
$CanonicalRelayPort = 9094
$PidFile = Join-Path $RepoRoot '.opspilot-pids.json'
$LegacyWebPidFile = Join-Path $RepoRoot '.opspilot-web.pid'

function Write-Step([string]$msg) {
  Write-Host "[OpsPilot] $msg" -ForegroundColor Cyan
}

function Fail([string]$msg, [int]$code = 1) {
  Write-Host "[OpsPilot ERROR] $msg" -ForegroundColor Red
  exit $code
}

function Resolve-WorkingPnpm {
  $candidates = New-Object System.Collections.Generic.List[string]
  try {
    $npmPrefix = (& npm config get prefix 2>$null).Trim()
    if ($npmPrefix) {
      $prefixPnpm = Join-Path $npmPrefix 'pnpm.cmd'
      if (Test-Path -LiteralPath $prefixPnpm) { $candidates.Add($prefixPnpm) }
    }
  } catch { }

  $onPath = Get-Command pnpm -All -ErrorAction SilentlyContinue
  foreach ($cmd in $onPath) {
    if ($cmd.Source -and -not $candidates.Contains($cmd.Source)) {
      $candidates.Add($cmd.Source)
    }
  }

  foreach ($candidate in $candidates) {
    try {
      $ver = & $candidate --version 2>$null
      if ($LASTEXITCODE -eq 0 -and $ver -match '^\d+\.\d+') {
        $dir = Split-Path -Parent $candidate
        $env:PATH = "$dir;$env:PATH"
        return $candidate
      }
    } catch { }
  }
  return $null
}

function Import-EnvFile([string]$path) {
  # Loads .env entries into THIS process environment only. NEVER prints values.
  Get-Content -LiteralPath $path | ForEach-Object {
    $line = $_.Trim()
    if ($line -and -not $line.StartsWith('#') -and $line.Contains('=')) {
      $idx = $line.IndexOf('=')
      $k = $line.Substring(0, $idx).Trim()
      $v = $line.Substring($idx + 1).Trim().Trim('"').Trim("'")
      [System.Environment]::SetEnvironmentVariable($k, $v, 'Process')
    }
  }
}

function Test-HttpUp([string]$url, [int]$timeoutSec = 2) {
  try {
    $resp = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec $timeoutSec
    return ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 500)
  } catch {
    return $false
  }
}

function Wait-Http([string]$label, [string]$url, [int]$timeoutSec = 120) {
  Write-Step "Waiting for $label ($url)..."
  $deadline = (Get-Date).AddSeconds($timeoutSec)
  while ((Get-Date) -lt $deadline) {
    if (Test-HttpUp $url 3) {
      Write-Step "  $label is ready."
      return
    }
    Start-Sleep -Seconds 2
  }
  Fail "Timed out waiting for $label at $url after ${timeoutSec}s."
}

function Save-PidMap([hashtable]$map) {
  ($map | ConvertTo-Json) | Set-Content -LiteralPath $PidFile -Encoding UTF8
}

function Stop-TrackedProcesses {
  if (Test-Path -LiteralPath $PidFile) {
    try {
      $json = Get-Content -LiteralPath $PidFile -Raw | ConvertFrom-Json
      foreach ($prop in $json.PSObject.Properties) {
        $procId = [int]$prop.Value
        if ($procId -gt 0) {
          Write-Step "Stopping $($prop.Name) (PID $procId)..."
          Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
        }
      }
    } catch { }
    Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
  }
  if (Test-Path -LiteralPath $LegacyWebPidFile) {
    try {
      $webPid = [int](Get-Content -LiteralPath $LegacyWebPidFile -Raw).Trim()
      Stop-Process -Id $webPid -Force -ErrorAction SilentlyContinue
    } catch { }
    Remove-Item -LiteralPath $LegacyWebPidFile -Force -ErrorAction SilentlyContinue
  }
}

function Stop-OpsPilotStack {
  Write-Step 'Stopping OpsPilot host services...'
  Stop-TrackedProcesses
  Write-Step 'Stopping OpsPilot Compose services...'
  $hasDocker = $null -ne (Get-Command docker -ErrorAction SilentlyContinue)
  if (-not $hasDocker) {
    Fail 'Docker CLI not found. Install Docker Desktop from https://www.docker.com/products/docker-desktop/'
  }
  & docker compose --profile core --profile ai --profile observability --profile demo --profile toxiproxy --profile ollama down
  if ($LASTEXITCODE -ne 0) {
    Fail 'docker compose down failed. Ensure Docker Desktop is running.'
  }
  Write-Step 'All OpsPilot services stopped cleanly.'
}

if ($Mode -eq 'stop') {
  Stop-OpsPilotStack
  exit 0
}

# 1. Prerequisite checks
Write-Step "Starting OpsPilot in '$Mode' mode from: $RepoRoot"

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Fail 'Docker is not installed. Fix: install Docker Desktop from https://www.docker.com/products/docker-desktop/ and restart Windows.'
}
& docker info --format '{{.ServerVersion}}' 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) {
  Fail 'Docker Desktop is not running. Fix: launch Docker Desktop, wait until it reports "Engine running", then re-run run.bat.'
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Fail 'Node.js is not installed. Fix: install Node.js LTS (v22+) from https://nodejs.org/ and re-run run.bat.'
}
$nodeVer = (& node -v).Trim()
Write-Step "Found Node.js $nodeVer"

$pnpmCmd = Resolve-WorkingPnpm
if (-not $pnpmCmd) {
  Fail "pnpm is missing or broken (corepack shim error). Fix: run 'npm install -g pnpm' and add your 'npm config get prefix' folder to PATH before Program Files\\nodejs."
}
$pnpmVer = (& $pnpmCmd --version).Trim()
Write-Step "Found pnpm $pnpmVer"

# 2. Environment file check (NEVER overwrite existing .env or print secret values)
$envFile = Join-Path $RepoRoot '.env'
$envExample = Join-Path $RepoRoot '.env.example'
if (-not (Test-Path -LiteralPath $envFile)) {
  if (-not (Test-Path -LiteralPath $envExample)) {
    Fail '.env.example is missing from the repository root.'
  }
  Copy-Item -LiteralPath $envExample -Destination $envFile
  Write-Host ''
  Write-Host '[OpsPilot] Created .env from .env.example (no existing .env was overwritten).' -ForegroundColor Yellow
  Write-Host 'Please open .env and fill in the required values before running again:' -ForegroundColor Yellow
  Write-Host '  - INTERNAL_SERVICE_TOKEN, WEBHOOK_HMAC_SECRET, OTP_HMAC_SECRET, SESSION_HMAC_SECRET (random hex strings)'
  Write-Host '  - TOTP_ENCRYPTION_KEY, EXECUTOR_SERVICE_TOKEN (random hex strings)'
  Write-Host '  - MONGO_URI (leave localhost for Docker core profile, or set your Atlas URI)'
  Write-Host '  - VITE_FIREBASE_* and FIREBASE_* (for Google Sign-In on http://localhost:5173)'
  Write-Host '  - SMTP_USER and SMTP_PASS (Gmail App Password) for real email OTP, or keep console in dev'
  Write-Host '  - Optional: GROQ_API_KEY / NVIDIA_API_KEY (or keep LLM_MODE=recorded for offline demo)'
  Write-Host ''
  Fail '.env was just initialized — please review/fill required values and re-run run.bat.' 2
}
Write-Step 'Existing .env detected (preserved untouched; secrets never printed).'
Import-EnvFile $envFile

# Ensure single canonical localhost origin (matches Firebase Authorized Domains + SameSite=Strict cookie)
if (-not $env:VITE_API_BASE_URL) { $env:VITE_API_BASE_URL = "$CanonicalApiUrl/api/v1" }
if (-not $env:CORS_ORIGINS) { $env:CORS_ORIGINS = $CanonicalWebUrl }
$env:EXECUTOR_SERVICE_URL = $CanonicalExecutorUrl
$env:AI_SERVICE_URL = $CanonicalAiUrl
$env:PROMETHEUS_URL = 'http://127.0.0.1:9090'
$env:LOKI_URL = 'http://127.0.0.1:3100'
$env:TEMPO_URL = 'http://127.0.0.1:3200'
$env:DEMO_CONTROL_GATEWAY_URL = 'http://127.0.0.1:8100'
$env:DEMO_CONTROL_CATALOG_URL = 'http://127.0.0.1:8101'
$env:DEMO_CONTROL_CHECKOUT_URL = 'http://127.0.0.1:8102'
$env:DEMO_CONTROL_PAYMENT_URL = 'http://127.0.0.1:8103'
$env:EXECUTOR_PORT = '4012'

# 3. Install workspace dependencies if missing & build Node packages
$nodeModules = Join-Path $RepoRoot 'node_modules'
if (-not (Test-Path -LiteralPath $nodeModules)) {
  Write-Step 'Installing workspace dependencies (pnpm install --frozen-lockfile)...'
  & $pnpmCmd install --frozen-lockfile
  if ($LASTEXITCODE -ne 0) {
    Fail 'pnpm install failed. Check network access and pnpm version.'
  }
} else {
  Write-Step 'node_modules already present; skipping full reinstall.'
}

Write-Step 'Building @opspilot/shared, @opspilot/executor, and @opspilot/api...'
& $pnpmCmd --filter @opspilot/shared --filter @opspilot/executor --filter @opspilot/api build
if ($LASTEXITCODE -ne 0) {
  Fail 'Failed to build workspace backend packages.'
}

# 4. Determine Compose profiles (ai runs in Linux Docker with real CPU embeddings!)
$composeArgs = @('compose', '--profile', 'core', '--profile', 'ai')
if ($Mode -eq 'demo') {
  $composeArgs += @('--profile', 'demo')
} elseif ($Mode -eq 'full') {
  $composeArgs += @('--profile', 'observability', '--profile', 'demo')
}
$composeArgs += @('up', '-d')

Write-Step "Starting Docker Compose stack: docker $($composeArgs -join ' ')"
& docker @composeArgs
if ($LASTEXITCODE -ne 0) {
  Fail 'docker compose up failed. Check Docker Desktop RAM limit and port availability.'
}

# 5. Wait for Docker health checks
Wait-Http 'Qdrant' 'http://127.0.0.1:6333/readyz' 90
Wait-Http 'AI service (Docker, real embeddings)' "$CanonicalAiUrl/health/ready" 180
if ($Mode -eq 'demo' -or $Mode -eq 'full') {
  Wait-Http 'demo gateway' 'http://127.0.0.1:8100/health/ready' 90
}
if ($Mode -eq 'full') {
  Wait-Http 'Prometheus' 'http://127.0.0.1:9090/-/ready' 90
  Wait-Http 'Grafana' 'http://127.0.0.1:3001/api/health' 90
}

# 6. Seed ONLY for demo / full modes (clearly labelled [SEED] data)
if ($Mode -eq 'demo' -or $Mode -eq 'full') {
  Write-Step 'Running idempotent [SEED] script for demo services...'
  & $pnpmCmd exec tsx (Join-Path $RepoRoot 'scripts\seed.ts') --dry-run
  if ($LASTEXITCODE -ne 0) {
    Write-Host '[OpsPilot WARN] Seed dry-run reported a non-zero exit; continuing.' -ForegroundColor Yellow
  }
}

# 7. Start host runtime services (Executor, Alertmanager HMAC Relay, API, Web UI)
$pids = @{}

if (-not (Test-HttpUp "$CanonicalExecutorUrl/health/live")) {
  Write-Step "Starting OpsPilot Executor on $CanonicalExecutorUrl ..."
  $execProc = Start-Process -FilePath 'node' `
    -ArgumentList (Join-Path $RepoRoot 'apps\executor\dist\server.js') `
    -WorkingDirectory $RepoRoot `
    -WindowStyle Minimized `
    -PassThru
  $pids['executor'] = $execProc.Id
  Wait-Http 'executor' "$CanonicalExecutorUrl/health/live" 30
} else {
  Write-Step "Executor already listening on $CanonicalExecutorUrl."
}

$relayListening = $false
try {
  $tcp = New-Object System.Net.Sockets.TcpClient
  $tcp.Connect('127.0.0.1', $CanonicalRelayPort)
  $tcp.Close()
  $relayListening = $true
} catch { }

if (-not $relayListening) {
  Write-Step "Starting Alertmanager HMAC relay on :$CanonicalRelayPort -> $CanonicalApiUrl/api/v1/ingest/alerts ..."
  $env:LISTEN_HOST = '0.0.0.0'
  $env:LISTEN_PORT = "$CanonicalRelayPort"
  $env:UPSTREAM_URL = "$CanonicalApiUrl/api/v1/ingest/alerts"
  $relayProc = Start-Process -FilePath 'node' `
    -ArgumentList (Join-Path $RepoRoot 'infra\alertmanager\hmac-relay.mjs') `
    -WorkingDirectory $RepoRoot `
    -WindowStyle Minimized `
    -PassThru
  $pids['relay'] = $relayProc.Id
} else {
  Write-Step "HMAC relay already listening on :$CanonicalRelayPort."
}

if (-not (Test-HttpUp "$CanonicalApiUrl/health/ready")) {
  Write-Step "Starting OpsPilot API + BullMQ workers on $CanonicalApiUrl ..."
  $apiProc = Start-Process -FilePath 'node' `
    -ArgumentList (Join-Path $RepoRoot 'apps\api\dist\server.js') `
    -WorkingDirectory $RepoRoot `
    -WindowStyle Minimized `
    -PassThru
  $pids['api'] = $apiProc.Id
  Wait-Http 'API' "$CanonicalApiUrl/health/ready" 45
} else {
  Write-Step "API already listening on $CanonicalApiUrl."
}

if (-not (Test-HttpUp $CanonicalWebUrl) -and $env:OPSPILOT_SKIP_WEB -ne '1') {
  Write-Step 'Building OpsPilot web dashboard (strict CSP, VITE_USE_MOCKS=false)...'
  & $pnpmCmd --filter @opspilot/web build
  if ($LASTEXITCODE -ne 0) {
    Fail 'Failed to build @opspilot/web.'
  }
  Write-Step "Starting OpsPilot web dashboard on $CanonicalWebUrl ..."
  $webProc = Start-Process -FilePath $pnpmCmd `
    -ArgumentList '--filter', '@opspilot/web', 'exec', 'vite', 'preview', '--port', '5173', '--strictPort', '--host', 'localhost' `
    -WorkingDirectory $RepoRoot `
    -WindowStyle Minimized `
    -PassThru
  $pids['web'] = $webProc.Id
  Wait-Http 'web app' $CanonicalWebUrl 60
}

if ($pids.Count -gt 0) {
  Save-PidMap $pids
}

# 8. Open browser at the ONE canonical URL (unless suppressed for automated tests)
if ($env:OPSPILOT_NO_BROWSER -ne '1') {
  Write-Step "Opening $CanonicalWebUrl in your default browser..."
  Start-Process $CanonicalWebUrl
}

Write-Step "OpsPilot ('$Mode') is UP."
Write-Step "  Web UI:   $CanonicalWebUrl   (use localhost — NOT 127.0.0.1 — for Firebase Auth + SameSite cookies)"
Write-Step "  API:      $CanonicalApiUrl"
Write-Step "  AI:       $CanonicalAiUrl (Docker, real neural embeddings)"
Write-Step "  Executor: $CanonicalExecutorUrl"
Write-Step "  Relay:    http://localhost:$CanonicalRelayPort"
Write-Step "  Qdrant:   http://localhost:6333"
if ($Mode -eq 'demo' -or $Mode -eq 'full') {
  Write-Step '  Demo GW:  http://localhost:8100'
}
if ($Mode -eq 'full') {
  Write-Step '  Obs:      Prometheus http://localhost:9090 | Grafana http://localhost:3001 | Loki http://localhost:3100 | Tempo http://localhost:3200'
}
Write-Step 'Run stop.bat (or run.bat stop) to shut everything down cleanly.'
exit 0
