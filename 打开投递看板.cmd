@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0.agents\skills\jobtrail\scripts\setup.ps1" -DashboardOnly %*
if errorlevel 1 (
  if "%~1"=="" pause
  exit /b 1
)
