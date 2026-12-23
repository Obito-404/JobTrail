@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0.agents\skills\jobtrail\scripts\setup.ps1" %*
set "result=%errorlevel%"
if "%~1"=="" pause
exit /b %result%
