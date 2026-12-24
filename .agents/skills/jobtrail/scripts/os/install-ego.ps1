$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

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
}

$cli = Find-JobTrailBrowser
if (!$cli) {
    Install-JobTrailBrowser
    $cli = Find-JobTrailBrowser
}
if ($cli) {
    Write-Host '请在 ego lite 中完成首次引导。'
    & $cli onboarding
    exit $LASTEXITCODE
}
