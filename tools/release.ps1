<#
  release.ps1 — DigWriter 一键发布脚本（版本推进 → 测试 → 构建 → 打包 → 文档/站点 → 双平台发布 → 旧版收敛）
  用法（仓库根目录 TechWrite 下执行）：
    powershell -ExecutionPolicy Bypass -File tools\release.ps1
    powershell -ExecutionPolicy Bypass -File tools\release.ps1 -Version 2.6.0 -Title "..." -Summary "..." -HighlightsFile notes.txt
    powershell -ExecutionPolicy Bypass -File tools\release.ps1 -Prebuilt -Version 3.1.0 -NoPruneOld # 发布已经编译并完整回归的当前版本
    powershell -ExecutionPolicy Bypass -File tools\release.ps1 -SkipPublish     # 只构建与生成待发布资料
  说明：
    - 不传 -Version 时自动把次版本 +1、修订号归零（并跳过已存在的本地 tag）。
    - 标题 / 摘要 / 亮点默认读取 tools\release-notes.json，可用参数覆盖。
    - Gitee 令牌来自 $env:GITEE_TOKEN / $env:GITEE_TOKEN_FILE，或参数 -TokenFile；脚本不打印令牌。
    - GitHub 使用 gh CLI（需已登录 xydd945/TechWrite）。
    - 默认保留旧版。v3.7.0 附件是安装器固定校验的资源来源。
#>
[CmdletBinding()]
param(
  [string]$Version = '',
  [string]$Date = '',
  [string]$Title = '',
  [string]$Summary = '',
  [string[]]$Highlights = @(),
  [string]$HighlightsFile = '',
  [string]$NotesFile = '',
  [string]$RealVerify = '',
  [string]$TokenFile = '',
  [string]$PublisherThumbprint = '',
  [switch]$Resume,
  [switch]$Prebuilt,
  [switch]$SkipTests,
  [switch]$SkipBuild,
  [switch]$SkipInno,
  [switch]$SkipPublish,
  [switch]$NoPruneOld = $true
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
. (Join-Path $PSScriptRoot 'workbench\storage.ps1')
Assert-WorkbenchSpace $Root 28GB
$releaseWork = Join-Path $Root '.tmp-build'
New-Item -ItemType Directory -Path $releaseWork -Force | Out-Null
if ((Get-Item -LiteralPath $releaseWork -Force).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) { throw 'Invalid staging directory' }
$TmpDir = Join-Path $releaseWork ('release-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $TmpDir | Out-Null
$RepoGh = 'xydd945/TechWrite'
$RepoGitee = 'wymvelyaten/tech-writer'

function Write-Utf8([string]$Path, [string]$Text, [switch]$Bom) {
  $enc = New-Object System.Text.UTF8Encoding([bool]$Bom)
  [System.IO.File]::WriteAllText($Path, $Text, $enc)
}
function Step([string]$msg) { Write-Host "`n=== $msg ===" -ForegroundColor Cyan }
function Fail([string]$msg) { Write-Host "`n[FAIL] $msg" -ForegroundColor Red; exit 1 }
function Run([string]$exe, [string[]]$arguments) {
  & $exe @arguments
  return $LASTEXITCODE
}
function Check-Last([string]$what) { if ($LASTEXITCODE -ne 0) { throw "命令失败 ($LASTEXITCODE): $what" } }
function Get-Sha([string]$p) { (Get-FileHash -Algorithm SHA256 -Path $p).Hash.ToLowerInvariant() }

try {
  if ($PublisherThumbprint -and $PublisherThumbprint -notmatch '^[A-Fa-f0-9]{40}$') {
    throw 'PublisherThumbprint must be a 40-digit hexadecimal certificate identifier'
  }
  if ($Prebuilt -and $Resume) { throw 'Choose either -Prebuilt or -Resume' }
  if ($Prebuilt) { $Resume = $true }
  Step '0/9 解析版本与发布说明'
  # Tauri embeds all frontend assets, including ignored files on disk.
  foreach ($assetRoot in 'ui','src-tauri/resources') {
    if (Get-ChildItem -LiteralPath $assetRoot -File -Recurse -Force | Where-Object { $_.Name -in 'lumi.json','DigWriter-Lumi.json' -or $_.Extension -in '.dwpack','.moc','.moc3' }) {
      throw '发布资源中存在本机精灵素材，请先移出嵌入目录。'
    }
  }
  if (-not $SkipPublish) {
    $privatePaths = git rev-list --objects HEAD -- ui/assets/assistant/lumi.json '*.dwpack'
    Check-Last 'verify private asset history'
    if ($privatePaths) { throw '发布历史中存在私有角色资源。请从干净的发布分支发布。' }
  }
  $cargoPath = Join-Path $Root 'src-tauri\Cargo.toml'
  $cargoText = [System.IO.File]::ReadAllText($cargoPath)
  if ($cargoText -notmatch '(?m)^version\s*=\s*"(\d+)\.(\d+)\.(\d+)"') { throw '无法从 src-tauri\Cargo.toml 读取版本号' }
  $OldVersion = "$($Matches[1]).$($Matches[2]).$($Matches[3])"
  $autoMajor = [int]$Matches[1]; $autoMinor = [int]$Matches[2] + 1
  if ($Resume) {
    if (-not $Version) { $Version = $OldVersion }
    if ($Version -ne $OldVersion) { throw "-Resume 需要版本号与当前版本一致: $Version != $OldVersion" }
  } else {
    if (-not $Version) {
      $Version = "$autoMajor.$autoMinor.0"
      while ((& git tag -l "v$Version") -or (& git ls-remote --tags origin "refs/tags/v$Version" 2>$null)) {
        $autoMinor++
        $Version = "$autoMajor.$autoMinor.0"
      }
    }
    if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw "版本号格式错误: $Version" }
    if ($Version -eq $OldVersion) { throw "新版本与当前版本相同: $Version" }
  }
  if (-not $Date) { $Date = Get-Date -Format 'yyyy-MM-dd' }

  if (-not $NotesFile) {
    $cand = Join-Path $Root 'tools\release-notes.json'
    if (Test-Path $cand) { $NotesFile = $cand }
  }
  $notes = $null
  if ($NotesFile -and (Test-Path $NotesFile)) {
    $notes = [System.IO.File]::ReadAllText($NotesFile) | ConvertFrom-Json
  }
  if (-not $Title -and $notes -and $notes.title) { $Title = [string]$notes.title }
  if (-not $Summary -and $notes -and $notes.summary) { $Summary = [string]$notes.summary }
  if ((-not $Highlights -or $Highlights.Count -eq 0) -and $notes -and $notes.highlights) {
    $Highlights = @($notes.highlights | ForEach-Object { [string]$_ })
  }
  if (-not $RealVerify -and $notes -and $notes.realVerify) { $RealVerify = [string]$notes.realVerify }
  if ($HighlightsFile) {
    if (-not (Test-Path $HighlightsFile)) { throw "找不到亮点文件: $HighlightsFile" }
    $path = if ([System.IO.Path]::IsPathRooted($HighlightsFile)) { $HighlightsFile } else { Join-Path $Root $HighlightsFile }
    $Highlights = @(Get-Content $path -Encoding UTF8 | Where-Object { $_.Trim() } | ForEach-Object { $_.Trim() })
  }
  if (-not $Title) { $Title = "DigWriter $Version 版本发布" }
  if (-not $Summary) { throw '缺少发布摘要：请在 tools\release-notes.json 填写 summary 或传 -Summary' }
  if (-not $Highlights -or $Highlights.Count -eq 0) { throw '缺少发布亮点：请在 tools\release-notes.json 填写 highlights 或传 -Highlights' }
  Write-Host "版本: $OldVersion -> $Version   日期: $Date"
  Write-Host "标题: $Title"

  # 发布前置检查
  if (-not $TokenFile) {
    if ($env:GITEE_TOKEN_FILE) { $TokenFile = $env:GITEE_TOKEN_FILE }
    else {
      $tf = Join-Path (Split-Path -Parent $Root) 'ai-info\仓库信息.txt'
      if (Test-Path $tf) { $TokenFile = $tf }
    }
  }
  if (-not $SkipPublish) {
    $branch = (& git branch --show-current | Out-String).Trim()
    if ($branch -ne 'main') { throw '发布目标是 main，请先合并待发布提交。' }
    if (& git tag --list "v$Version") { throw "标签 v$Version 已存在，未改动旧版。" }
    if (-not $env:GITEE_TOKEN) {
      if (-not $TokenFile -or -not (Test-Path $TokenFile)) { throw "缺少 Gitee 令牌：设置 `$env:GITEE_TOKEN 或提供 -TokenFile" }
      $hasTok = [bool]((Get-Content $TokenFile -Encoding UTF8 | Where-Object { $_ -match '^\s*[0-9a-fA-F]{32}\s*$' }) | Select-Object -First 1)
      if (-not $hasTok) { throw "令牌文件未找到 32 位十六进制 Gitee 令牌: $TokenFile" }
      $env:GITEE_TOKEN_FILE = $TokenFile
    }
    & gh auth status *> $null
    if ($LASTEXITCODE -ne 0) { throw 'gh auth status 未通过，请先 gh auth login' }
    foreach ($rm in 'origin', 'gitee') {
      & git remote get-url $rm *> $null
      if ($LASTEXITCODE -ne 0) { throw "缺少 git remote: $rm" }
    }
  }

  Step '1/9 同步版本号与 DigWriter 品牌资源'
  $manifestPath = Join-Path $TmpDir 'release-manifest.json'
  if (-not $Resume) {
  # 注意：下面各文件精确替换版本字面量
  $p = Join-Path $Root 'src-tauri\Cargo.toml'; $t = [System.IO.File]::ReadAllText($p); $nt = [regex]::Replace($t, '(?m)^version\s*=\s*"\d+\.\d+\.\d+"', "version = `"$Version`""); [System.IO.File]::WriteAllText($p, $nt, (New-Object System.Text.UTF8Encoding($false))); Write-Host '  updated src-tauri\Cargo.toml'
  $p = Join-Path $Root 'src-tauri\Cargo.lock'; $t = [System.IO.File]::ReadAllText($p); if ($t -notmatch '(?s)name = "dig-writer"\r?\nversion = "[^"]+"') { throw 'Cargo.lock 中未找到 dig-writer 版本' }; $nt = [regex]::Replace($t, '(?s)(name = "dig-writer"\r?\nversion = ")[^"]+(")', "`${1}$Version`${2}"); [System.IO.File]::WriteAllText($p, $nt, (New-Object System.Text.UTF8Encoding($false))); Write-Host '  updated src-tauri\Cargo.lock'
  $p = Join-Path $Root 'src-tauri\tauri.conf.json'; $t = [System.IO.File]::ReadAllText($p); if ($t -notmatch '"version"\s*:\s*"[^"]+"') { throw 'tauri.conf.json 中未找到 version' }; $nt = [regex]::Replace($t, '("version"\s*:\s*")[^"]+(")', "`${1}$Version`${2}"); [System.IO.File]::WriteAllText($p, $nt, (New-Object System.Text.UTF8Encoding($false))); Write-Host '  updated src-tauri\tauri.conf.json'
  $p = Join-Path $Root 'src-tauri\inno\DigWriter.iss'; $t = [System.IO.File]::ReadAllText($p); if ($t -notmatch '#define MyAppVersion\s+"[^"]+"') { throw 'DigWriter.iss 中未找到 MyAppVersion' }; $nt = [regex]::Replace($t, '(#define MyAppVersion\s+")[^"]+(")', "`${1}$Version`${2}"); [System.IO.File]::WriteAllText($p, $nt, (New-Object System.Text.UTF8Encoding($false))); Write-Host '  updated src-tauri\inno\DigWriter.iss'
  $p = Join-Path $Root 'ui\js\app.js'; $t = [System.IO.File]::ReadAllText($p); if ($t -notmatch "var appVersionLabel = 'v[^']+';") { throw "app.js 中未找到 appVersionLabel" }; $nt = [regex]::Replace($t, "(var appVersionLabel = 'v)[^']+(';)", "`${1}$Version`${2}"); [System.IO.File]::WriteAllText($p, $nt, (New-Object System.Text.UTF8Encoding($false))); Write-Host '  updated ui\js\app.js'
  $p = Join-Path $Root 'ui\index.html'; $t = [System.IO.File]::ReadAllText($p); $nt = $t.Replace("v$OldVersion", "v$Version"); if ($nt -ne $t) { [System.IO.File]::WriteAllText($p, $nt, (New-Object System.Text.UTF8Encoding($false))); Write-Host '  updated ui\index.html' }

  & python tools\gen-digwriter-art.py
  Check-Last 'python tools\gen-digwriter-art.py'

  # 先生成两种包共同收录的 README 和 CHANGELOG。最终校验值稍后写入发布说明。
  $pre = [ordered]@{ version = $Version; oldVersion = $OldVersion; date = $Date; title = $Title; summary = $Summary; highlights = @($Highlights); prepareHandbook = $true }
  Write-Utf8 $manifestPath ($pre | ConvertTo-Json -Depth 5)
  & node (Join-Path $Root 'tools\release-docs.mjs') readme $manifestPath
  Check-Last 'release-docs readme'
  } else {
    Write-Host '  (-Resume) 复用现有版本号、品牌资源与 README'
  }

  Step '2/9 回归测试（前端、安装向导与 Windows 窗口）'
  $testsNote = '按 -SkipTests 跳过'
  if ($Resume) { $testsNote = '续跑时未重复执行回归测试，结果见首次构建日志。' }
  if (-not $Resume -and -not $SkipTests) {
    foreach ($jf in 'ui\js\app.js', 'ui\js\pdfview.js', 'ui\js\pdfoutline.js', 'ui\js\dock.js') {
      & node --check (Join-Path $Root $jf)
      Check-Last "node --check $jf"
    }
    $tests = @(Get-ChildItem (Join-Path $Root 'tools') -Filter 'test-*.js' | Sort-Object Name)
    Write-Host "Running $($tests.Count) node regression suites..."
    $failed = @()
    foreach ($t in $tests) {
      $out = & node $t.FullName 2>&1
      if ($LASTEXITCODE -ne 0) { $failed += $t.Name; Write-Host "  FAIL $($t.Name)" -ForegroundColor Red; ($out | Select-Object -Last 12) | ForEach-Object { Write-Host "    $_" } }
    }
    if ($failed.Count -gt 0) { throw "回归测试失败: $($failed -join ', ')" }
    Write-Host "  ALL PASS ($($tests.Count) suites)"
    & cargo test --release --locked --manifest-path (Join-Path $Root 'src-tauri\inno\launcher\Cargo.toml')
    Check-Last 'cargo test digwriter-setup'
    $testsNote = "$($tests.Count) 个 Node 回归脚本、核心 JS 语法检查和安装向导 Rust 测试全部通过。"
  }

  if ($Prebuilt) {
    $qa = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $releaseWork 'qa\regression-summary.json') | ConvertFrom-Json
    $suites = @(Get-ChildItem -LiteralPath $PSScriptRoot -Filter 'test-*.js' -File | ForEach-Object Name | Sort-Object)
    $passed = @($qa.rows | Where-Object Status -eq 'PASS' | ForEach-Object Suite | Sort-Object)
    if (!$suites.Count -or $qa.fail -or $qa.timeout -or $qa.pass -ne $suites.Count -or (Compare-Object $suites $passed)) {
      throw 'Prebuilt release requires a complete passing regression summary'
    }
    foreach ($jf in 'ui\js\app.js','ui\js\project-deck.js','ui\js\hdl-workflow.js','ui\js\wave-deck.js','ui\js\device-session.js') {
      & node --check $jf
      Check-Last "node --check $jf"
    }
    & cargo test --release --locked --manifest-path (Join-Path $Root 'src-tauri\inno\launcher\Cargo.toml')
    Check-Last 'cargo test digwriter-setup'
    $testsNote = "$($qa.pass) 个 Node 回归脚本、核心 JS 语法检查和安装向导默认 Rust 测试均通过。"
    $prior = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $Root 'site\releases.json') | ConvertFrom-Json
    $OldVersion = $prior.releases[0].version
  }

  Step '3/9 构建 Release 主程序与三卡片安装包'
  $exePath = Join-Path $Root 'src-tauri\target\release\dig-writer.exe'
  $setupPath = Join-Path $Root "dist\DigWriter_${Version}_x64-setup.exe"
  $zipPath = Join-Path $Root "dist\DigWriter_${Version}_x64-portable.zip"
  if (-not $Resume -and (-not $SkipBuild -or -not $SkipInno)) {
    $distDir = Join-Path $Root 'dist'
    New-Item -ItemType Directory -Force $distDir | Out-Null
    # The upload list is explicit. Leave other versions, user files and evidence intact.
    Assert-WorkbenchSpace $Root 28GB
  }
  if (-not $Resume -and -not $SkipBuild) {
    $npx = Get-Command npx.cmd -ErrorAction SilentlyContinue
    if (-not $npx) { $npx = Get-Command npx -ErrorAction SilentlyContinue }
    if (-not $npx) { throw '找不到 npx，无法运行 Tauri CLI 构建' }
    & $npx.Source --yes @tauri-apps/cli@2 build
    Check-Last 'tauri build'
    if (-not (Test-Path $exePath)) { throw "未找到构建产物: $exePath" }
  }
  if (-not (Test-Path $exePath)) { throw "缺少 Release 可执行文件: $exePath（需要先构建）" }
  if (-not $Resume -and -not $SkipInno) {
    & (Join-Path $Root 'tools\build-inno.ps1')
  }
  & (Join-Path $Root 'tools\check-installer.ps1') -Path $setupPath -Version $Version
  & node (Join-Path $PSScriptRoot 'installer-avatars.cjs') verify $setupPath
  Check-Last 'installer offline avatar receipt'

  if ($PublisherThumbprint) {
    & (Join-Path $PSScriptRoot 'check-publisher.ps1') -Path @($exePath,$setupPath) -PublisherThumbprint $PublisherThumbprint
  }

  Step '4/9 打包便携版 zip 并实测哈希'
  if (-not $Resume) {
    & node (Join-Path $PSScriptRoot 'handbook\portable.cjs')
    Check-Last 'portable build and verification'
  } else {
    Write-Host '  (-Resume) 复用已有便携包'
  }
  if (-not (Test-Path $zipPath)) { throw "便携包未生成: $zipPath" }

  if ($Prebuilt) {
    & node (Join-Path $PSScriptRoot 'handbook\portable.cjs') --verify
    Check-Last 'portable archive contents'
  }
  if ($Resume -or $PublisherThumbprint) {
    & node (Join-Path $PSScriptRoot 'handbook\portable.cjs') --verify-binary
    Check-Last 'portable executable verification'
  }
  $binOut = Join-Path $Root 'dist\dig-writer.exe'
  Copy-Item $exePath $binOut -Force
  $setupHash = Get-Sha $setupPath; $setupSize = (Get-Item $setupPath).Length
  $portableHash = Get-Sha $zipPath; $portableSize = (Get-Item $zipPath).Length
  $binHash = Get-Sha $binOut; $binSize = (Get-Item $binOut).Length
  $sumsName = "SHA256SUMS-v$Version.txt"
  $sumsPath = Join-Path $Root "dist\$sumsName"
  $sumLines = @(
    ("{0}  {1}  {2}" -f $setupHash.ToUpperInvariant(), (Split-Path $setupPath -Leaf), $setupSize),
    ("{0}  {1}  {2}" -f $portableHash.ToUpperInvariant(), (Split-Path $zipPath -Leaf), $portableSize),
    ("{0}  {1}  {2}" -f $binHash.ToUpperInvariant(), 'dig-writer.exe', $binSize)
  ) -join "`r`n"
  Write-Utf8 $sumsPath ($sumLines + "`r`n") -Bom
  $sumsHash = Get-Sha $sumsPath; $sumsSize = (Get-Item $sumsPath).Length
  Write-Host ("  setup   : {0}  {1} B" -f $setupHash, $setupSize)
  Write-Host ("  portable: {0}  {1} B" -f $portableHash, $portableSize)
  Write-Host ("  binary  : {0}  {1} B" -f $binHash, $binSize)
  Write-Host ("  sums    : {0}  {1} B" -f $sumsHash, $sumsSize)

  Step '5/9 生成发布说明 / CHANGELOG / README / site 数据'
  $buildNote = "Tauri Release 主程序 dig-writer.exe（$('{0:N0}' -f $binSize) B）。Rust/WebView2 向导内嵌 Inno Setup 7（lzma2）安装引擎（$('{0:N0}' -f $setupSize) B）。便携包包含图文手册，逐文件验证完成（$('{0:N0}' -f $portableSize) B）。"
  $manifest = [ordered]@{
    version = $Version; oldVersion = $OldVersion; date = $Date; title = $Title; summary = $Summary; highlights = @($Highlights);
    tests = $testsNote; build = $buildNote; realVerify = $RealVerify;
    keepHistory = [bool]$NoPruneOld;
    knownIssues = @($notes.knownIssues | Where-Object { $_ });
    assets = [ordered]@{
      installer = [ordered]@{ fileName = (Split-Path $setupPath -Leaf); sizeBytes = [long]$setupSize; sha256 = $setupHash };
      portable = [ordered]@{ fileName = (Split-Path $zipPath -Leaf); sizeBytes = [long]$portableSize; sha256 = $portableHash };
      checksums = [ordered]@{ fileName = $sumsName; sizeBytes = [long]$sumsSize; sha256 = $sumsHash };
      binary = [ordered]@{ fileName = 'dig-writer.exe'; sizeBytes = [long]$binSize; sha256 = $binHash }
    }
  }
  Write-Utf8 $manifestPath ($manifest | ConvertTo-Json -Depth 8)
  if (-not $Resume -or $Prebuilt) {
    & node (Join-Path $Root 'tools\release-docs.mjs') apply $manifestPath
    Check-Last 'release-docs apply'
  } else {
    Write-Host '  (-Resume) 复用已生成的发布说明 / CHANGELOG / site 数据'
  }
  & node (Join-Path $Root 'site\check-data.js')
  Check-Last 'site/check-data.js'

  if ($SkipPublish) {
    Step '6-9/9 已生成待发布资料，跳过提交、标签与远端发布'
    return
  }

  Step '6/9 提交 feat + 打 tag'
  $addPaths = @('src-tauri/src', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock', 'src-tauri/tauri.conf.json', 'src-tauri/inno', 'src-tauri/icons', 'tools', 'ui', 'docs/reports', 'site', 'README.md', 'CHANGELOG.md', '.gitignore', '开发文档.md', 'docs/skills/techwriter-release-publish.md', 'docs/skills/techwriter-release-publish/references/troubleshooting.md')
  if (& git ls-files -- src-tauri/nsis/installer.nsi) { $addPaths += 'src-tauri/nsis/installer.nsi' }
  # A document opened in its own folder may leave private workspace
  # metadata under docs/reports. Never stage that data with a release.
  $addPaths += ':(exclude,glob)**/.digwriter/**'
  & git add -A -- @addPaths
  Check-Last 'git add'
  & git status --short
  $tag = "v$Version"
  $featMsg = "feat(release): DigWriter $Version 版本发布($Title)"
  & git commit -m $featMsg
  Check-Last 'git commit (feat)'
  & git tag $tag
  Check-Last "git tag $tag"
  $docPath = Join-Path $Root "docs\reports\$Date-$Version-发布说明.md"

  Step '7/9 推送 commit 与 tag，创建 GitHub / Gitee Release'
  & git push origin main; Check-Last 'git push origin main'
  & git push origin $tag; Check-Last "git push origin $tag"
  & git push gitee main; Check-Last 'git push gitee main'
  & git push gitee $tag; Check-Last "git push gitee $tag"

  & gh release create $tag --verify-tag $setupPath $zipPath $sumsPath --repo $RepoGh --title "DigWriter $tag" --notes-file $docPath
  Check-Last 'gh release create'
  $ghViewRaw = (& gh release view $tag --repo $RepoGh --json tagName,url,publishedAt,assets | Out-String)
  Check-Last 'gh release view'
  Write-Utf8 (Join-Path $TmpDir 'gh-view.json') $ghViewRaw
  # Keep the API timezone when newer PowerShell versions infer DateTime.
  $releaseDates = @{}
  if ((Get-Command ConvertFrom-Json).Parameters.ContainsKey('DateKind')) { $releaseDates['DateKind'] = 'String' }
  $ghView = $ghViewRaw | ConvertFrom-Json @releaseDates
  $localSizes = @{}
  $localSizes[(Split-Path $setupPath -Leaf)] = [long]$setupSize
  $localSizes[(Split-Path $zipPath -Leaf)] = [long]$portableSize
  $localSizes[$sumsName] = [long]$sumsSize
  if (@($ghView.assets).Count -ne 3) { throw "GitHub 资产数量异常: $(@($ghView.assets).Count)" }
  $ghAssets = @()
  foreach ($a in $ghView.assets) {
    if (-not $localSizes.ContainsKey($a.name)) { throw "GitHub 出现未知资产: $($a.name)" }
    if ([long]$a.size -ne $localSizes[$a.name]) { throw "GitHub 资产体积不符: $($a.name) size=$($a.size) local=$($localSizes[$a.name])" }
    $ghAssets += [ordered]@{ name = [string]$a.name; size = [long]$a.size; digest = [string]$a.digest }
    Write-Host ("  gh asset OK: {0} ({1} B)" -f $a.name, $a.size)
  }

  $tokArg = @()
  if ($env:GITEE_TOKEN_FILE) { $tokArg = @('--tokenfile', $env:GITEE_TOKEN_FILE) }
  $createRaw = (& node tools\gitee-release.mjs create $RepoGitee $tag $docPath "DigWriter $tag" @tokArg | Select-Object -Last 1 | Out-String).Trim()
  Check-Last 'gitee create'
  $geCreate = $createRaw | ConvertFrom-Json
  $geId = [string]$geCreate.id
  if (-not $geId) { throw "Gitee release 创建返回异常: $createRaw" }
  Write-Host "  gitee release id=$geId"
  $mirrorFiles = @($sumsPath)
  $volumes = [ordered]@{}
  foreach ($kind in 'installer','portable') {
    $file = $manifest.assets[$kind]
    $assetPath = Join-Path $Root ("dist\" + $file.fileName)
    if ($file.sizeBytes -le 100MB) { $mirrorFiles += $assetPath; continue }
    $volumeDir = Join-Path $Root "dist\gitee-v$Version"
    $partInfo = (& node tools\split-installer.cjs $assetPath $volumeDir | Out-String).Trim()
    Check-Last "split $kind for mirror"
    $bundle = $partInfo | ConvertFrom-Json
    if ($bundle.sha256 -ne $file.sha256 -or $bundle.size -ne $file.sizeBytes) {throw 'Unexpected split input'}
    $volumes[$kind] = @($bundle.parts)
    $localSizes.Remove($file.fileName)
    foreach ($part in $bundle.parts) {
      $localSizes[$part.name]=[long]$part.size
      $mirrorFiles += Join-Path $volumeDir $part.name
    }
  }
  $uploadOpts = @()
  if ($NoPruneOld) { $uploadOpts += '--allow-checksum-mirror' }
  $uploadRaw = (& node tools\gitee-release.mjs upload $RepoGitee $geId @uploadOpts @mirrorFiles @tokArg | Select-Object -Last 1 | Out-String).Trim()
  Check-Last 'gitee upload'
  $listRaw = (& node tools\gitee-release.mjs list $RepoGitee $geId @tokArg | Select-Object -Last 1 | Out-String).Trim()
  Check-Last 'gitee list'
  $ge = $listRaw | ConvertFrom-Json @releaseDates
  if ([string]$ge.id -ne $geId -or $ge.tag_name -ne $tag) { throw 'Gitee 返回了其他版本' }
  $limited = ($uploadRaw | ConvertFrom-Json).limitedByQuota -eq $true
  if ($limited) {
    if (-not $NoPruneOld -or @($ge.assets).Count -ne 1 -or $ge.assets[0].name -ne $sumsName) {
      throw 'Gitee 配额已满且现有附件与仅校验清单模式不符'
    }
    $mirrorFiles = @($sumsPath)
    Write-Host '  Gitee 仓库附件配额不足，保留历史版本，正在回读公开校验清单。完整包请使用 GitHub。'
  }
  if (@($ge.assets).Count -ne $mirrorFiles.Count) { throw "Gitee 附件数量异常: $(@($ge.assets).Count)" }
  foreach ($a in $ge.assets) {
    if (-not $localSizes.ContainsKey($a.name)) { throw "Gitee 出现未知附件: $($a.name)" }
    if ([long]$a.size -ne $localSizes[$a.name]) { throw "Gitee 附件体积不符: $($a.name) size=$($a.size) local=$($localSizes[$a.name])" }
    Write-Host ("  gitee asset OK: {0} id={1} ({2} B)" -f $a.name, $a.id, $a.size)
  }
  $pub = [ordered]@{
    github = [ordered]@{ url = [string]$ghView.url; publishedAt = [string]$ghView.publishedAt; assets = @($ghAssets) };
    gitee = [ordered]@{ id = [long]$ge.id; createdAt = [string]$ge.created_at; url = [string]$ge.html_url; attachments = @($ge.assets | ForEach-Object { [ordered]@{ id = [long]$_.id; name = [string]$_.name; size = [long]$_.size } }) }
  }
  if ($limited -or $volumes.Count) {
    $volumeReceipt = Join-Path $TmpDir 'volumes.json'
    if ($limited) {
      $pub.gitee['checksumsOnly'] = $true
      $volumes = [ordered]@{}
      Write-Utf8 $volumeReceipt '{"checksumsOnly":true}'
    } else {
      Write-Utf8 $volumeReceipt ($volumes | ConvertTo-Json -Depth 8)
    }
    $actual = (& node tools\verify-gitee-downloads.cjs $manifestPath $volumeReceipt | Out-String).Trim()
    Check-Last 'Gitee public download verification'
    foreach ($kind in $volumes.Keys) { $pub.gitee[$kind+'Parts'] = $volumes[$kind] }
    $pub.gitee['verified'] = $actual | ConvertFrom-Json
  }
  Write-Utf8 (Join-Path $TmpDir 'release-pub.json') ($pub | ConvertTo-Json -Depth 8)

  Step '8/9 回填发布记录（§6 / site / dist 说明）并二次提交推送'
  & node (Join-Path $Root 'tools\release-docs.mjs') publish $manifestPath (Join-Path $TmpDir 'release-pub.json')
  Check-Last 'release-docs publish'
  & node (Join-Path $Root 'site\check-data.js')
  Check-Last 'site/check-data.js (after publish)'
  & git add -A -- docs/reports site README.md CHANGELOG.md ':(exclude,glob)**/.digwriter/**'
  Check-Last 'git add (docs)'
  & git commit -m "docs(release): $Version 发布记录与 Gitee 附件回填"
  Check-Last 'git commit (docs)'
  & git push origin main; Check-Last 'git push origin main (docs)'
  & git push gitee main; Check-Last 'git push gitee main (docs)'

  & gh release edit $tag --repo $RepoGh --title "DigWriter $tag" --notes-file $docPath
  Check-Last 'gh release edit'
  & node tools\gitee-release.mjs body $RepoGitee $geId $docPath "DigWriter $tag" $tag @tokArg | Out-Null
  Check-Last 'gitee body update'

  if (-not $NoPruneOld) {
    Step '9/9 清理旧版本 Release 与标签（仅保留当前版本）'
    $ghListRaw = (& gh release list --repo $RepoGh --limit 100 --json tagName | Out-String)
    Check-Last 'gh release list'
    $ghList = $ghListRaw | ConvertFrom-Json
    foreach ($r in @($ghList)) {
      if ($r.tagName -and $r.tagName -ne $tag) {
        & gh release delete $r.tagName --repo $RepoGh --yes --cleanup-tag
        Check-Last "gh release delete $($r.tagName)"
        Write-Host "  removed GitHub release $($r.tagName)"
      }
    }
    foreach ($t in @(& git tag -l 'v*')) {
      if ($t -and $t -ne $tag) { & git tag -d $t | Out-Null; Write-Host "  removed local tag $t" }
    }
    # 远端可能残留旧 tag
    foreach ($rm in 'origin', 'gitee') {
      $rtags = @(& git ls-remote --tags $rm 'refs/tags/v*' | ForEach-Object { if ($_ -match 'refs/tags/(v\d+\.\d+\.\d+)$') { $Matches[1] } } | Select-Object -Unique)
      foreach ($rt in $rtags) {
        if ($rt -and $rt -ne $tag) {
          $eap = $ErrorActionPreference
          $ErrorActionPreference = 'Continue'
          & git push $rm ":refs/tags/$rt" 2>&1 | Out-Null
          $delCode = $LASTEXITCODE
          $ErrorActionPreference = $eap
          if ($delCode -eq 0) { Write-Host "  removed remote tag $rm $rt" } else { Write-Host "  [warn] failed to delete remote tag $rm $rt (exit $delCode)" }
        }
      }
    }
    $pruneRaw = (& node tools\gitee-release.mjs prune $RepoGitee $tag @tokArg | Select-Object -Last 1 | Out-String)
    Check-Last 'gitee prune'
    $prune = $pruneRaw | ConvertFrom-Json
    foreach ($r in @($prune.removed)) { Write-Host "  removed Gitee release $($r.tag_name) (id=$($r.id) http=$($r.http))" }
  } else {
    Write-Host '[skip] 旧版本清理（-NoPruneOld）'
  }

  Step '完成'
  Write-Host "DigWriter $tag 已发布："
  Write-Host "  GitHub: https://github.com/$RepoGh/releases/tag/$tag"
  Write-Host "  Gitee : https://gitee.com/$RepoGitee/releases/tag/$tag"
  Write-Host "  发布说明: $docPath"
  Write-Host "  dist: setup $('{0:N0}' -f $setupSize) B, portable $('{0:N0}' -f $portableSize) B, sha256 已核对"
}
catch {
  Write-Host "`n[ERROR] $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
finally {
  # Remove only metadata created by this release. The parent also holds QA logs.
  if ((Test-Path -LiteralPath $TmpDir -PathType Container) -and
      !(Get-Item -LiteralPath $TmpDir -Force).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint) -and
      !(Get-Item -LiteralPath $releaseWork -Force).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
    foreach ($name in 'gh-view.json','release-manifest.json','release-pub.json','volumes.json') {
      $path = Join-Path $TmpDir $name
      if (Test-Path -LiteralPath $path -PathType Leaf) { Remove-Item -LiteralPath $path -Force -ErrorAction Continue }
    }
    if (!(Get-ChildItem -LiteralPath $TmpDir -Force)) { [IO.Directory]::Delete($TmpDir) }
  }
}
