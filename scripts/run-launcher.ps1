<#
.SYNOPSIS
  OpsPilot Windows launcher invoked by run.bat and stop.bat.
  Handles paths with spaces and "&", requires zero bash/WSL/make,
  never overwrites an existing .env, and never prints secrets.
#>
param(
  [ValidateSet('core', 'demo', 'full', 'stop')]
  [string]$Mode = 'core'
)

$ErrorActionPreference = 'Stop'

# Resolve repo root cleanly from this script's location (safe with spaces and "&")
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location -LiteralPath $RepoRoot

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

function Stop-OpsPilotStack {
  Write-Step 'Stopping OpsPilot Compose services...'
  $hasDocker = $null -ne (Get-Command docker -ErrorAction SilentlyContinue)
  if (-not $hasDocker) {
    Fail 'Docker CLI not found. Install Docker Desktop from https://www.docker.com/products/docker-desktop/'
  }
  & docker compose --profile core --profile observability --profile demo --profile toxiproxy --profile ollama down
  if ($LASTEXITCODE -ne 0) {
    Fail 'docker compose down failed. Ensure Docker Desktop is running.'
  }

  # Stop local Vite/mock background PID file if present
  $pidFile = Join-Path $RepoRoot '.opspilot-web.pid'
  if (Test-Path -LiteralPath $pidFile) {
    try {
      $webPid = [int](Get-Content -LiteralPath $pidFile -Raw).Trim()
      Stop-Process -Id $webPid -Force -ErrorAction SilentlyContinue
    } catch { }
    Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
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
  Write-Host '  - VITE_FIREBASE_* and FIREBASE_* (for Google Sign-In)'
  Write-Host '  - SMTP_USER and SMTP_PASS (Gmail App Password) for real email OTP, or keep console in dev'
  Write-Host '  - Optional: GROQ_API_KEY / NVIDIA_API_KEY (or keep LLM_MODE=recorded for offline demo)'
  Write-Host ''
  Fail '.env was just initialized — please review/fill required values and re-run run.bat.' 2
}
Write-Step 'Existing .env detected (preserved untouched; secrets never printed).'

# 3. Install workspace dependencies if missing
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

# Build @opspilot/shared so web/api/executor imports resolve cleanly
Write-Step 'Building @opspilot/shared...'
& $pnpmCmd --filter @opspilot/shared build
if ($LASTEXITCODE -ne 0) {
  Fail 'Failed to build @opspilot/shared.'
}

# 4. Determine Compose profiles (default lightest: core)
$composeArgs = @('compose', '--profile', 'core')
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

# 5. Wait for core health checks
function Wait-TcpOrHttp([string]$label, [string]$url, [int]$timeoutSec = 90) {
  Write-Step "Waiting for $label ($url)..."
  $deadline = (Get-Date).AddSeconds($timeoutSec)
  while ((Get-Date) -lt $deadline) {
    try {
      $resp = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3
      if ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 500) {
        Write-Step "  $label is ready."
        return
      }
    } catch { }
    Start-Sleep -Seconds 2
  }
  Fail "Timed out waiting for $label at $url after ${timeoutSec}s."
}

Wait-TcpOrHttp 'Qdrant' 'http://127.0.0.1:6333/readyz' 90
if ($Mode -eq 'demo' -or $Mode -eq 'full') {
  Wait-TcpOrHttp 'demo gateway' 'http://127.0.0.1:8100/health/ready' 90
}
if ($Mode -eq 'full') {
  Wait-TcpOrHttp 'Prometheus' 'http://127.0.0.1:9090/-/ready' 90
  Wait-TcpOrHttp 'Grafana' 'http://127.0.0.1:3001/api/health' 90
}

# 6. Seed ONLY for demo / full modes (clearly labelled [SEED] data)
if ($Mode -eq 'demo' -or $Mode -eq 'full') {
  Write-Step 'Running idempotent [SEED] script for demo services...'
  & $pnpmCmd exec tsx (Join-Path $RepoRoot 'scripts\seed.ts') --dry-run
  if ($LASTEXITCODE -ne 0) {
    Write-Host '[OpsPilot WARN] Seed dry-run reported a non-zero exit; continuing.' -ForegroundColor Yellow
  }
}

# 7. Launch web dashboard dev server (mock or local API) if not running on :5173
$webUrl = 'http://127.0.0.1:5173'
$webUp = $false
try {
  $null = Invoke-WebRequest -Uri $webUrl -UseBasicParsing -TimeoutSec 2
  $webUp = $true
} catch { }

if (-not $webUp -and $env:OPSPILOT_SKIP_WEB -ne '1') {
  Write-Step 'Building OpsPilot web dashboard (preserves strict script-src self CSP)...'
  & $pnpmCmd --filter @opspilot/web build
  if ($LASTEXITCODE -ne 0) {
    Fail 'Failed to build @opspilot/web.'
  }
  Write-Step 'Starting OpsPilot web dashboard preview on http://127.0.0.1:5173 ...'
  $webProc = Start-Process -FilePath $pnpmCmd `
    -ArgumentList '--filter', '@opspilot/web', 'exec', 'vite', 'preview', '--port', '5173', '--strictPort', '--host', '127.0.0.1' `
    -WorkingDirectory $RepoRoot `
    -WindowStyle Minimized `
    -PassThru
  Set-Content -LiteralPath (Join-Path $RepoRoot '.opspilot-web.pid') -Value $webProc.Id
  Wait-TcpOrHttp 'web app' $webUrl 60
}

# 8. Open browser (unless suppressed for automated tests)
if ($env:OPSPILOT_NO_BROWSER -ne '1') {
  Write-Step "Opening $webUrl in your default browser..."
  Start-Process $webUrl
}

Write-Step "OpsPilot ('$Mode') is UP. Web: $webUrl | Qdrant: http://127.0.0.1:6333"
if ($Mode -eq 'demo' -or $Mode -eq 'full') {
  Write-Step 'Demo Gateway: http://127.0.0.1:8100'
}
if ($Mode -eq 'full') {
  Write-Step 'Prometheus: http://127.0.0.1:9090 | Grafana: http://127.0.0.1:3001 | Loki: http://127.0.0.1:3100 | Tempo: http://127.0.0.1:3200'
}
Write-Step 'Run stop.bat (or run.bat stop) to shut everything down cleanly.'
exit 0
