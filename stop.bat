@echo off
setlocal EnableExtensions

rem OpsPilot Windows One-Click Stopper
set "REPO_ROOT=%~dp0"
if "%REPO_ROOT:~-1%"=="\" set "REPO_ROOT=%REPO_ROOT:~0,-1%"

powershell -NoProfile -ExecutionPolicy Bypass -File "%REPO_ROOT%\scripts\run-launcher.ps1" -Mode stop
set "EXIT_CODE=%ERRORLEVEL%"

if not "%EXIT_CODE%"=="0" (
  echo.
  echo [OpsPilot] Stop failed with error code %EXIT_CODE%.
)
if /I not "%OPSPILOT_NO_PAUSE%"=="1" (
  echo.
  pause
)
exit /b %EXIT_CODE%
