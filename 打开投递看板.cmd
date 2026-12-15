@echo off
setlocal
pushd "%~dp0dashboard"
if not exist "node_modules\vue\dist\vue.global.prod.js" (
  call npm ci --no-audit --no-fund
  if errorlevel 1 goto failed
)
node --disable-warning=ExperimentalWarning start.mjs --open
if errorlevel 1 goto failed
popd
exit /b 0

:failed
echo Could not open the JobTrail dashboard.
popd
pause
exit /b 1
