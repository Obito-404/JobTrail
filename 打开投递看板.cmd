@echo off
setlocal
pushd "%~dp0dashboard"
set "install="
if not exist "node_modules\vue\dist\vue.global.prod.js" set "install=1"
if not exist "node_modules\@fontsource-variable\mona-sans\files\mona-sans-latin-wght-normal.woff2" set "install=1"
if not exist "node_modules\@fontsource-variable\geist-mono\files\geist-mono-latin-wght-normal.woff2" set "install=1"
if not exist "node_modules\leaflet.markercluster\dist\leaflet.markercluster.js" set "install=1"
if not exist "node_modules\gcoord\dist\gcoord.global.prod.js" set "install=1"
if not exist "node_modules\pdfjs-dist\legacy\build\pdf.mjs" set "install=1"
if not exist "node_modules\pdfkit\js\pdfkit.js" set "install=1"
if not exist "node_modules\prosemirror-view\dist\index.js" set "install=1"
if not exist "node_modules\esbuild\lib\main.js" set "install=1"
if defined install (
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
