# Compatibility entry for existing Windows builds.
$ErrorActionPreference = 'Stop'
node.exe (Join-Path $PSScriptRoot 'package.mjs')
exit $LASTEXITCODE
