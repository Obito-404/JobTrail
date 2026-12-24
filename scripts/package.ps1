# Build from a Git checkout. Include only runtime source files and static assets.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = Split-Path -Parent $PSScriptRoot
$skill = '.agents/skills/jobtrail'
$tracked = git -C $root ls-files -- $skill dashboard
if ($LASTEXITCODE -ne 0 -or !$tracked) { throw '请从 JobTrail 的 Git 工作区打包。' }
$files = @(
    'README.md'
    foreach ($image in 'dashboard','jobs','progress','interviews','review','automation','automation-logs','preferences','resume') {
        "docs/images/$image.png"
    }
    '.gitignore'
    'dashboard/.gitignore'
    '一键初始化.cmd'
    '打开投递看板.cmd'
    "$skill/scripts/setup.ps1"
    "$skill/scripts/dashboard.mjs"
    "$skill/scripts/schedule.mjs"
    "$skill/scripts/automation.mjs"
    "$skill/scripts/access/browser.mjs"
    "$skill/scripts/access/intervals.mjs"
    foreach ($name in 'state','clock','limits','access','activity','plan','queue','authorization','store','executor','runner','launcher','worker') {
        "$skill/scripts/scheduler/$name.mjs"
    }
    foreach ($name in 'index','probe','boss','51job','liepin','zhaopin') {
        "$skill/scripts/platforms/$name.mjs"
    }
    "$skill/scripts/workflows/incremental.mjs"
    "$skill/scripts/workflows/review.mjs"
    "$skill/scripts/workflows/ranking.mjs"
    "$skill/scripts/workflows/browser.mjs"
    'dashboard/automation-service.mjs'
    'dashboard/automation.js'
    'dashboard/activity.js'
    'dashboard/automation.css'
    "$skill/references/schedule.md"
    "$skill/references/architecture.md"
    $tracked | Where-Object {
        $_ -match "^$skill/(SKILL\.md|agents/openai\.yaml|references/[\w-]+\.md|scripts/(?:[\w-]+/)*[\w-]+\.mjs)$" -or
        $_ -match '^dashboard/([\w-]+\.(js|mjs|css)|index\.template\.html|package(-lock)?\.json)$' -or
        $_ -match '^dashboard/assets/[\w/-]+\.(js|css|svg|woff|txt)$'
    }
) | Sort-Object -Unique

$dist = [IO.Directory]::CreateDirectory((Join-Path $root 'dist')).FullName
$output = Join-Path $dist 'JobTrail.zip'
$tempZip = Join-Path $dist ("JobTrail-" + [guid]::NewGuid() + ".zip")
try {
    $archive = [IO.Compression.ZipFile]::Open($tempZip, 'Create')
    try {
        foreach ($path in $files) {
            $source = Join-Path $root $path
            $target = "JobTrail/$path"
            if ($path.StartsWith('dashboard/')) { $target = "JobTrail/$skill/$path" }
            if ($path -eq 'README.md' -or $path -match '^dashboard/.*\.mjs$') {
                # Resolve the logo and dashboard imports in the portable layout.
                $content = [IO.File]::ReadAllText($source)
                if ($path -eq 'README.md') {
                    $content = $content.Replace('src="dashboard/', "src=""$skill/dashboard/")
                } else {
                    $content = $content.Replace("../$skill/scripts/", '../scripts/')
                }
                $writer = [IO.StreamWriter]::new($archive.CreateEntry($target).Open(), [Text.UTF8Encoding]::new($false))
                try { $writer.Write($content) } finally { $writer.Dispose() }
            } else {
                $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $source, $target)
            }
        }
    } finally { $archive.Dispose() }
    Move-Item -LiteralPath $tempZip -Destination $output -Force
    Write-Host "已打包 $($files.Count) 个文件到 $output"
} finally {
    if (Test-Path -LiteralPath $tempZip) { Remove-Item -LiteralPath $tempZip }
}
