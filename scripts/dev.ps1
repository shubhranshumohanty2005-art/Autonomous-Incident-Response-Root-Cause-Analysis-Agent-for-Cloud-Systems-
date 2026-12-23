<#
.SYNOPSIS
  Cross-platform Windows helper mirroring Makefile targets for OpsPilot.
  Portable pnpm resolution (no hardcoded machine paths) and Dockerized mypy
  (avoids Windows Smart App Control blocking compiled mypy DLLs).
.EXAMPLE
  .\scripts\dev.ps1 -Task test
  .\scripts\dev.ps1 -Task typecheck
  .\scripts\dev.ps1 -Task mock
#>
param(
  [ValidateSet('setup', 'up', 'down', 'mock', 'lint', 'typecheck', 'typecheck-ai', 'test')]
  [string]$Task = 'test',
  [string]$Profile = 'core'
)

$ErrorActionPreference = 'Stop'

function Resolve-Pnpm {
  $candidates = New-Object System.Collections.Generic.List[string]

  # 1. Prefer npm global prefix (works even when Node's corepack shim is broken)
  try {
    $npmPrefix = (& npm config get prefix 2>$null).Trim()
    if ($npmPrefix) {
      $prefixPnpm = Join-Path $npmPrefix 'pnpm.cmd'
      if (Test-Path $prefixPnpm) { $candidates.Add($prefixPnpm) }
    }
  } catch { }

  # 2. Check all pnpm executables on PATH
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
        # Ensure child scripts calling bare `pnpm` resolve to this working binary
        $dir = Split-Path -Parent $candidate
        $env:PATH = "$dir;$env:PATH"
        return $candidate
      }
    } catch { }
  }

  throw @"
Could not find a working pnpm installation.
Tried: $($candidates -join ', ')
Fix: run 'npm install -g pnpm' (and ensure `npm config get prefix` is on your PATH before Program Files\nodejs),
then re-run this script.
"@
}

function Invoke-PythonMypy {
  $pyExe = 'apps/ai/.venv/Scripts/python.exe'
  # Prefer Dockerized mypy on Windows where Smart App Control may block compiled mypy .pyd files.
  $hasDocker = $null -ne (Get-Command docker -ErrorAction SilentlyContinue)
  if ($hasDocker) {
    & docker info --format '{{.ServerVersion}}' 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) {
      $repoRoot = (Get-Location).Path
      Write-Host 'Running mypy in Docker (python:3.11-slim)...'
      & docker run --rm `
        -v "${repoRoot}/apps/ai:/workspace/apps/ai:ro" `
        -v "opspilot-mypy-cache:/tmp/mypy-cache" `
        -w /workspace/apps/ai `
        python:3.11-slim `
        sh -c "pip install -q --no-cache-dir pydantic==2.14.4 fastapi==0.168.4 mypy==2.5.0 types-PyYAML types-jsonschema && mypy --cache-dir /tmp/mypy-cache app"
      if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
      return
    }
  }

  if (Test-Path $pyExe) {
    Write-Host 'Docker not available; attempting local mypy...'
    & $pyExe -m mypy apps/ai/app
    if ($LASTEXITCODE -ne 0) {
      throw 'Local mypy failed (on Windows this can happen if Application Control blocks mypy DLLs). Start Docker Desktop and re-run typecheck-ai.'
    }
    return
  }

  throw 'Neither Docker nor apps/ai/.venv is available to run mypy.'
}

$pyExe = 'apps/ai/.venv/Scripts/python.exe'

switch ($Task) {
  'setup' {
    $pnpmCmd = Resolve-Pnpm
    & $pnpmCmd install --frozen-lockfile
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    if (-not (Test-Path $pyExe)) { py -3.11 -m venv apps/ai/.venv }
    & $pyExe -m pip install --upgrade pip
    & $pyExe -m pip install -r apps/ai/requirements-wave0.txt
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }
  'up' {
    docker compose --profile $Profile up -d
  }
  'down' {
    docker compose --profile core --profile observability --profile demo down
  }
  'mock' {
    $pnpmCmd = Resolve-Pnpm
    & $pnpmCmd --filter @opspilot/shared mock:server
  }
  'lint' {
    $pnpmCmd = Resolve-Pnpm
    & $pnpmCmd lint
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    & $pyExe -m ruff check apps/ai
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }
  'typecheck' {
    $pnpmCmd = Resolve-Pnpm
    & $pnpmCmd typecheck
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Invoke-PythonMypy
  }
  'typecheck-ai' {
    Invoke-PythonMypy
  }
  'test' {
    $pnpmCmd = Resolve-Pnpm
    & $pnpmCmd test
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    $env:PYTHONPATH = 'apps/ai'
    & $pyExe -m pytest apps/ai/tests
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }
}
