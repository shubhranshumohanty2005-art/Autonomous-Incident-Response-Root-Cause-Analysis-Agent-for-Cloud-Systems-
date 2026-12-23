@echo off
setlocal EnableExtensions

rem OpsPilot Windows One-Click Launcher
rem Supports: run.bat (core), run.bat demo, run.bat full, run.bat stop
rem Safe for paths containing spaces and "&" characters.

set "REPO_ROOT=%~dp0"
if "%REPO_ROOT:~-1%"=="\" set "REPO_ROOT=%REPO_ROOT:~0,-1%"

set "MODE=%~1"
if "%MODE%"=="" set "MODE=core"

if /I "%MODE%"=="stop" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%REPO_ROOT%\scripts\run-launcher.ps1" -Mode stop
  set "EXIT_CODE=%ERRORLEVEL%"
  goto :finish
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%REPO_ROOT%\scripts\run-launcher.ps1" -Mode "%MODE%"
set "EXIT_CODE=%ERRORLEVEL%"

:finish
if not "%EXIT_CODE%"=="0" (
  echo.
  echo [OpsPilot] Launcher exited with error code %EXIT_CODE%.
)
if /I not "%OPSPILOT_NO_PAUSE%"=="1" (
  echo.
  pause
)
exit /b %EXIT_CODE%
