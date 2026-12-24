[CmdletBinding()]
param([switch]$DashboardOnly, [switch]$CoreOnly, [switch]$CheckOnly, [switch]$Inspect, [switch]$NoOpen)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$version = '24.24.0'
$architecture = if ($env:PROCESSOR_ARCHITEW6432 -eq 'ARM64' -or $env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
$name = "node-v$version-win-$architecture"
$root = Join-Path $env:LOCALAPPDATA 'JobTrail\runtime'
$runtime = Join-Path $root $name

function Test-JobTrailNode {
    if (!(Get-Command node.exe -ErrorAction SilentlyContinue) -or
        !(Get-Command npm.cmd -ErrorAction SilentlyContinue)) { return $false }
    node.exe --no-warnings -e "try { const [m,n]=process.versions.node.split('.').map(Number); if(m<22 || (m===22 && n<13)) process.exit(1); require('node:sqlite') } catch { process.exit(1) }"
    if ($LASTEXITCODE -ne 0) { return $false }
    try { npm.cmd --version *> $null; return $LASTEXITCODE -eq 0 }
    catch { return $false }
}

# Use a verified, private copy when the host has no suitable runtime.
function Install-JobTrailNode {
    $checksums = @{
        x64 = '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
        arm64 = 'e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f'
    }
    $temp = [IO.Directory]::CreateDirectory((Join-Path $root ([guid]::NewGuid().ToString()))).FullName
    try {
        $archive = Join-Path $temp 'node.zip'
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/v$version/$name.zip" -OutFile $archive -TimeoutSec 180
        $hash = [Security.Cryptography.SHA256]::Create()
        $stream = [IO.File]::OpenRead($archive)
        try { $digest = [BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-', '') }
        finally { $stream.Dispose(); $hash.Dispose() }
        if ($digest -ne $checksums[$architecture]) {
            throw 'Node.js 安装包校验失败，已停止。'
        }
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [IO.Compression.ZipFile]::ExtractToDirectory($archive, $temp)
        [IO.Directory]::Move((Join-Path $temp $name), $runtime)
    } finally {
        if ([IO.Path]::GetDirectoryName($temp) -eq [IO.Path]::GetFullPath($root)) {
            Remove-Item -LiteralPath $temp -Recurse -Force
        }
    }
}

try {
    if ($CoreOnly -and $DashboardOnly) { throw '请选择一种检查范围。' }
    if (!(Test-JobTrailNode)) {
        $env:Path = "$runtime;$env:Path"
        if (!(Test-JobTrailNode)) {
            if ($Inspect) {
                $missing = @('runtime')
                $pending = @()
                if (!$CoreOnly) { $pending += 'dashboard' }
                if (!$CoreOnly -and !$DashboardOnly) {
                    $localEgo = Join-Path $HOME '.local\share\ego\active_version_dir\ego-browser.exe'
                    if ((Get-Command ego-browser.exe -ErrorAction SilentlyContinue) -or (Test-Path -LiteralPath $localEgo)) { $pending += 'egoBrowser' }
                    else { $missing += 'egoBrowser' }
                }
                @{status='needs_install';missing=$missing;pending=$pending} | ConvertTo-Json -Compress
                exit 0
            }
            if ($CheckOnly) { throw '缺少可用的 Node.js 22.13+、npm 或 SQLite。' }
            Write-Host '正在为 JobTrail 安装 Node.js 和 npm …'
            Install-JobTrailNode
            if (!(Test-JobTrailNode)) { throw 'Node.js 运行环境未通过复查。' }
        }
    }
    $options = @()
    if ($DashboardOnly) { $options += '--dashboard-only' }
    if ($CoreOnly) { $options += '--core-only' }
    if ($CheckOnly) { $options += '--check-only' }
    if ($Inspect) { $options += '--inspect' }
    if ($NoOpen) { $options += '--no-open' }
    node.exe --disable-warning=ExperimentalWarning (Join-Path $PSScriptRoot 'setup.mjs') @options
    exit $LASTEXITCODE
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
