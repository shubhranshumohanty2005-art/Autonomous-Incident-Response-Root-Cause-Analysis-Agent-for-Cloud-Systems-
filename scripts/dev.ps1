<#
.SYNOPSIS
  Cross-platform Windows helper mirroring Makefile targets for OpsPilot.
.EXAMPLE
  .\scripts\dev.ps1 -Task test
  .\scripts\dev.ps1 -Task mock
#>
param(
  [ValidateSet('setup', 'up', 'down', 'mock', 'lint', 'typecheck', 'test')]
  [string]$Task = 'test',
  [string]$Profile = 'core'
)

$ErrorActionPreference = 'Stop'
$pnpmCmd = if (Test-Path 'D:\npm-global\pnpm.cmd') { 'D:\npm-global\pnpm.cmd' } else { 'pnpm' }
$pyExe = 'apps/ai/.venv/Scripts/python.exe'

switch ($Task) {
  'setup' {
    & $pnpmCmd install
    if (-not (Test-Path $pyExe)) { py -3.11 -m venv apps/ai/.venv }
    & $pyExe -m pip install -r apps/ai/requirements-wave0.txt
  }
  'up' {
    docker compose --profile $Profile up -d
  }
  'down' {
    docker compose --profile core --profile observability --profile demo down
  }
  'mock' {
    & $pnpmCmd --filter @opspilot/shared mock:server
  }
  'lint' {
    & $pnpmCmd lint
    & $pyExe -m ruff check apps/ai
  }
  'typecheck' {
    & $pnpmCmd typecheck
    & $pyExe -m mypy apps/ai/app
  }
  'test' {
    & $pnpmCmd test
    & $pyExe -m pytest apps/ai/tests
  }
}
