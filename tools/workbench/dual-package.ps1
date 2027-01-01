param([ValidatePattern('^[a-z][a-z0-9-]+$')][string]$Label='review')
$ErrorActionPreference='Stop'
. "$PSScriptRoot/storage.ps1"
$repo=(Resolve-Path "$PSScriptRoot/../..").Path
Assert-WorkbenchSpace $repo 22GB
$source=Join-Path $repo ".tmp-build/dual-$Label"
$bin=Join-Path $source 'bin'
$config=Get-Content -Raw -LiteralPath (Join-Path $source 'src-tauri/tauri.conf.json')|ConvertFrom-Json
$tabs=$Label.StartsWith('tabs')
$tiers=$Label.StartsWith('tiers')
$reports=$Label.StartsWith('reports')
$pack=$Label.StartsWith('avatarpack')
$catalog=$Label.StartsWith('avatarcatalog')
$lumi=$Label.StartsWith('avatarlumi')
$avatar=$Label.StartsWith('avatar')
$studio=$avatar -or $Label.StartsWith('reportsstudio')
$workspace=$Label.StartsWith('reportsremote')
$identity=if($pack){'com.digwriter.packpreview'}elseif($catalog){'com.digwriter.catalogpreview'}elseif($lumi){'com.digwriter.lumipreview'}elseif($avatar){'com.digwriter.avatarpreview'}elseif($studio){'com.digwriter.studiopreview'}elseif($workspace){'com.digwriter.workspacepreview'}elseif($reports){'com.digwriter.reportsdesk'}elseif($tiers){'com.digwriter.tiersdesk'}elseif($tabs){'com.digwriter.tabsdesk'}else{'com.digwriter.dualtest'}
$mutex=if($pack){'DigWriter.PackPreview'}elseif($catalog){'DigWriter.CatalogPreview'}elseif($lumi){'DigWriter.LumiPreview'}elseif($avatar){'DigWriter.AvatarPreview'}elseif($studio){'DigWriter.StudioPreview'}elseif($workspace){'DigWriter.WorkspacePreview'}elseif($reports){'DigWriter.ReportsDesk'}elseif($tiers){'DigWriter.TiersDesk'}elseif($tabs){'DigWriter.TabsDesk'}else{'DigWriter.DualTest'}
$folder=if($pack){'DigWriter-PackPreview'}elseif($catalog){'DigWriter-CatalogPreview'}elseif($lumi){'DigWriter-LumiPreview'}elseif($avatar){'DigWriter-AvatarPreview'}elseif($studio){'DigWriter-StudioPreview'}elseif($workspace){'DigWriter-WorkspacePreview'}elseif($reports){'DigWriter-ReportPreview'}elseif($tiers){'DigWriter-TiersPreview'}elseif($tabs){'DigWriter-TabsPreview'}else{'DigWriter-DualPreview'}
if($Label -match '^(fsdbpreview|mdpreview|uxpreview|wavepreview|rtlpreview|engpreview)'){
  Push-Location $repo
  try{
    node tools/workbench/package-desktop-preview.cjs $Label
    if($LASTEXITCODE){throw 'Preview verification failed'}
  }finally{Pop-Location}
  return
}
if($config.identifier -ne $identity){throw 'Not a preview binary'}
$src=Get-Content -Raw -LiteralPath (Join-Path $source 'src-tauri/src/main.rs')
if(!$src.Contains($mutex) -or !$src.Contains($folder) -or $src.Contains('    migrate_legacy_app_dirs();')){throw 'Preview identity checks failed'}
$dest=if($pack){Join-Path $repo 'dist/avatars-offline'}elseif($catalog){Join-Path $repo 'dist/avatar-catalog-preview'}elseif($lumi){Join-Path $repo 'dist/lumi-preview'}elseif($Label.StartsWith('avatarmenu')){Join-Path $repo 'dist/live2d-models-preview'}elseif($avatar){Join-Path $repo 'dist/live2d-preview'}elseif($studio){Join-Path $repo 'dist/studio-preview'}elseif($workspace){Join-Path $repo 'dist/remote-workspace-preview'}elseif($reports){Join-Path $repo 'dist/html-reader-preview'}elseif($tiers){Join-Path $repo 'dist/two-level-preview'}elseif($Label -eq 'tabszoom'){Join-Path $repo 'dist/wave-zoom-preview'}elseif($tabs){Join-Path $repo 'dist/tabs-workbench-preview'}else{Join-Path $repo 'dist/dual-workbench-preview'}
if(Test-Path -LiteralPath $dest){throw 'Preview already exists'}
[void](New-Item -ItemType Directory -Path $dest)
foreach($item in 'dig-writer.exe','ai-tools','billion-context','digwriter-server','xorg','xserver'){
  Copy-Item -Recurse -LiteralPath (Join-Path $bin $item) -Destination $dest
}
if($pack){
  $collection=Join-Path $bin 'DigWriter-Avatars.dwpack'
  if(!(Test-Path -LiteralPath $collection -PathType Leaf)){throw 'Missing offline collection'}
  Copy-Item -LiteralPath $collection -Destination $dest
}
foreach($item in 'LICENSE','THIRD_PARTY_NOTICES.md','licenses'){
  Copy-Item -Recurse -LiteralPath (Join-Path $repo $item) -Destination $dest
}
$guide=[IO.File]::ReadAllText((Join-Path $repo 'docs/guide/dual-workbench.md'))
$guide=$guide.Substring($guide.IndexOf('# ')).Replace('../images/guide/','images/')
$guide=$guide.Substring(0,$guide.LastIndexOf([char]10,$guide.LastIndexOf('](../engineering/')))
if($workspace){
  $guide=[IO.File]::ReadAllText((Join-Path $repo 'docs/guide/terminals.md'))
  $guide=$guide.Substring($guide.IndexOf('## 在文件侧栏打开 Linux 工程'))
  $guide=$guide.Substring(0,$guide.IndexOf('### 主机与会话')).Replace('../images/guide/','images/')
}
if($studio){
  $guide=[IO.File]::ReadAllText((Join-Path $repo 'docs/engineering/unified-studio.md')).Replace('../images/guide/','images/')
}
if($avatar){
  $assistant=[IO.File]::ReadAllText((Join-Path $repo 'docs/guide/assistant.md'))
  $start=$assistant.IndexOf('### 默认外观与可选 Lumi')
  $end=$assistant.IndexOf('**AI 功能可选。**')
  if($start -lt 0 -or $end -le $start){throw 'Live2D instructions missing'}
  $guide="# DigWriter 悬浮精灵开发预览`n`n解压后启动 dig-writer.exe。使用独立配置，在精灵右键菜单中选择「切换模型」可随时更换外观。`n`n"+$assistant.Substring($start,$end-$start)+$guide
}
if($pack){
  $guide="# DigWriter 个人离线模型包`n`n右键精灵 → 预载模型库 → 选择缩略图 → 使用此模型。保留 DigWriter-Avatars.dwpack 与程序在同一目录。请勿对外分发本机提供的素材。`n`n"+$guide
}
[IO.File]::WriteAllText((Join-Path $dest 'GUIDE.md'),$guide)
$images=New-Item -ItemType Directory -Path (Join-Path $dest 'images')
$figures=if($studio){@('studio-preview.png','studio-companion.png','studio-quick.png')}elseif($workspace){@('remote-connect.webp')}else{@('dual-layout.png','dual-narrow.png','wave-box-zoom.png','html-report.png')}
foreach($file in $figures){
  Copy-Item -LiteralPath (Join-Path $repo "docs/images/guide/$file") -Destination $images.FullName
}
if($studio){
  Push-Location $repo
  try{
    node -e "const h=require('./tools/handbook/build.cjs');h.build().then(({book,atlas})=>{h.writeArtifact(process.argv[1],'DigWriter-Guide.html',book);h.writeArtifact(process.argv[1],'Atlas.zip',atlas)}).catch(e=>{console.error(e);process.exitCode=1})" $dest
    if($LASTEXITCODE){throw 'Offline studio handbook build failed'}
  }finally{Pop-Location}
}
$exe=Join-Path $dest 'dig-writer.exe'
$hash=(Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash
if($hash -ne (Get-FileHash -LiteralPath (Join-Path $bin 'dig-writer.exe')).Hash){throw 'Copy verification failed'}
$sums="$hash  dig-writer.exe"
if($pack){
  $dataHash=(Get-FileHash -LiteralPath (Join-Path $dest 'DigWriter-Avatars.dwpack')).Hash
  if($dataHash -ne (Get-FileHash -LiteralPath $collection).Hash){throw 'Collection copy mismatch'}
  $sums+="`r`n$dataHash  DigWriter-Avatars.dwpack"
}
[IO.File]::WriteAllText((Join-Path $dest 'SHA256SUMS.txt'),$sums)
Write-Output "$exe $hash"
