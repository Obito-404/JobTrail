[CmdletBinding()]
param([switch]$DashboardOnly, [switch]$CheckOnly)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

function Update-JobTrailPath {
    $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path = "$machinePath;$userPath;$env:Path"
}

function Test-JobTrailNode {
    if (!(Get-Command node.exe -ErrorAction SilentlyContinue) -or
        !(Get-Command npm.cmd -ErrorAction SilentlyContinue)) { return $false }
    $version = node.exe -p 'process.versions.node'
    return $LASTEXITCODE -eq 0 -and [version]$version -ge [version]'22.13.0'
}

function Find-JobTrailBrowser {
    $roots = @($env:LOCALAPPDATA, $env:ProgramW6432, $env:ProgramFiles, ${env:ProgramFiles(x86)})
    foreach ($root in $roots) {
        if (!$root) { continue }
        $app = Join-Path $root 'Citro Labs\ego lite\Application'
        $browser = Join-Path $app 'ego.exe'
        if (!(Test-Path -LiteralPath $browser -PathType Leaf)) { continue }
        $version = [Diagnostics.FileVersionInfo]::GetVersionInfo($browser)
        $folder = @($version.FileMajorPart, $version.FileMinorPart, $version.FileBuildPart, $version.FilePrivatePart) -join '.'
        $cli = Join-Path $app "$folder\ego-browser.exe"
        if (Test-Path -LiteralPath $cli -PathType Leaf) { return $cli }
    }
}

function Install-JobTrailBrowser {
    $installer = Join-Path ([IO.Path]::GetTempPath()) ("jobtrail-ego-" + [guid]::NewGuid() + ".exe")
    try {
        Write-Host '正在下载 ego lite。请留意 Windows 的安装提示并在应用中完成首次引导。'
        Invoke-WebRequest -UseBasicParsing -Uri 'https://cdn.ego.app/setup/windows/x64/egoliteSetup.exe' -OutFile $installer
        $signature = Get-AuthenticodeSignature -LiteralPath $installer
        if ($signature.Status -ne 'Valid' -or
            $signature.SignerCertificate.Subject -notmatch '(?:^|,\s*)O="?CITRO LABS PTE\. LIMITED"?(?:,|$)') {
            throw 'ego lite 安装包签名验证失败，请从 https://lite.ego.app/ 获取安装程序。'
        }
        $process = Start-Process -FilePath $installer -ArgumentList '--silent=allow-uac' -PassThru -WindowStyle Hidden
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) { throw "ego lite 安装失败，退出码 $($process.ExitCode)" }
    } finally {
        if (Test-Path -LiteralPath $installer) { Remove-Item -LiteralPath $installer -Force }
    }
    Update-JobTrailPath
}

function Get-JobTrailEnvironment {
    $json = node.exe --disable-warning=ExperimentalWarning (Join-Path $PSScriptRoot 'jobs.mjs') doctor --local --data-dir $probeDirectory
    $result = $json | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0) { throw $result.error }
    if ($result.sqlite.status -ne 'ready') { throw $result.sqlite.message }
    if ($result.dashboard.status -eq 'unavailable') { throw $result.dashboard.message }
    return $result
}

try {
    if (!(Test-JobTrailNode)) {
        if ($CheckOnly -or !(Get-Command winget.exe -ErrorAction SilentlyContinue)) {
            throw '请安装带 npm 的 Node.js 22.13 或更高版本，地址 https://nodejs.org/ 。'
        }
        Write-Host '正在通过 WinGet 安装 Node.js LTS ...'
        winget.exe install --id OpenJS.NodeJS.LTS --exact --source winget --accept-source-agreements --accept-package-agreements
        Update-JobTrailPath
        if (!(Test-JobTrailNode)) { throw '请检查 Node.js 版本及 PATH，重开终端后再试。' }
    }
    Write-Host "Node.js $(node.exe --version)"
    # Probe an empty path so setup never needs to open a user's job history.
    $probeDirectory = Join-Path ([IO.Path]::GetTempPath()) ("jobtrail-check-" + [guid]::NewGuid())
    $state = Get-JobTrailEnvironment
    $dashboard = $state.dashboard.path
    if ($state.dashboard.status -eq 'needs_install' -and !$CheckOnly) {
        Write-Host '正在安装看板、简历与地图依赖 ...'
        Push-Location -LiteralPath $dashboard
        try {
            npm.cmd ci --no-audit --no-fund --prefer-offline
            if ($LASTEXITCODE -ne 0) { throw '安装依赖失败，请检查 npm 网络连接后重试。' }
        } finally { Pop-Location }
        $state = Get-JobTrailEnvironment
    }
    if ($state.dashboard.status -ne 'ready') { throw "看板依赖缺失或版本不符 $($state.dashboard.missing -join ', ')" }
    Write-Host 'SQLite 和看板依赖已就绪。'
    if ($DashboardOnly) {
        if (!$CheckOnly) {
            node.exe --disable-warning=ExperimentalWarning (Join-Path $dashboard 'start.mjs') --open
            if ($LASTEXITCODE -ne 0) { throw '看板启动失败。' }
        }
        exit 0
    }
    if ($state.egoBrowser.status -eq 'missing' -and !$CheckOnly) {
        Update-JobTrailPath
        if (!(Get-Command ego-browser.exe -ErrorAction SilentlyContinue)) {
            $cli = Find-JobTrailBrowser
            if (!$cli) {
                Install-JobTrailBrowser
                $cli = Find-JobTrailBrowser
            }
            if ($cli -and !(Get-Command ego-browser.exe -ErrorAction SilentlyContinue)) {
                Write-Host '请在 ego lite 中完成首次引导。'
                & $cli onboarding
                Update-JobTrailPath
            }
        }
        $state = Get-JobTrailEnvironment
    }
    if ($state.egoBrowser.status -ne 'ready') {
        throw '请在 ego lite 中完成首次引导，重启 AI 助手或终端后再次运行初始化。下载地址 https://lite.ego.app/'
    }
    ego-browser.exe skill | Out-Null
    if ($LASTEXITCODE -ne 0) { throw '请更新 ego lite 后再试。' }
    Write-Host "$($state.egoBrowser.version) 已就绪。"
    Write-Host '在 AI 助手中打开项目文件夹，说「用 JobTrail 检查求职环境」，按提示登录和导入简历。'
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
