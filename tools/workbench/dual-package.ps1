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
$identity=if($reports){'com.digwriter.reportsdesk'}elseif($tiers){'com.digwriter.tiersdesk'}elseif($tabs){'com.digwriter.tabsdesk'}else{'com.digwriter.dualtest'}
$mutex=if($reports){'DigWriter.ReportsDesk'}elseif($tiers){'DigWriter.TiersDesk'}elseif($tabs){'DigWriter.TabsDesk'}else{'DigWriter.DualTest'}
$folder=if($reports){'DigWriter-ReportPreview'}elseif($tiers){'DigWriter-TiersPreview'}elseif($tabs){'DigWriter-TabsPreview'}else{'DigWriter-DualPreview'}
if($config.identifier -ne $identity){throw 'Not a preview binary'}
$src=Get-Content -Raw -LiteralPath (Join-Path $source 'src-tauri/src/main.rs')
if(!$src.Contains($mutex) -or !$src.Contains($folder) -or $src.Contains('    migrate_legacy_app_dirs();')){throw 'Preview identity checks failed'}
$dest=if($reports){Join-Path $repo 'dist/html-reader-preview'}elseif($tiers){Join-Path $repo 'dist/two-level-preview'}elseif($Label -eq 'tabszoom'){Join-Path $repo 'dist/wave-zoom-preview'}elseif($tabs){Join-Path $repo 'dist/tabs-workbench-preview'}else{Join-Path $repo 'dist/dual-workbench-preview'}
if(Test-Path -LiteralPath $dest){throw 'Preview already exists'}
[void](New-Item -ItemType Directory -Path $dest)
foreach($item in 'dig-writer.exe','ai-tools','billion-context','digwriter-server','xorg','xserver'){
  Copy-Item -Recurse -LiteralPath (Join-Path $bin $item) -Destination $dest
}
foreach($item in 'LICENSE','THIRD_PARTY_NOTICES.md','licenses'){
  Copy-Item -Recurse -LiteralPath (Join-Path $repo $item) -Destination $dest
}
$guide=[IO.File]::ReadAllText((Join-Path $repo 'docs/guide/dual-workbench.md'))
$guide=$guide.Substring($guide.IndexOf('# ')).Replace('../images/guide/','images/')
$guide=$guide.Substring(0,$guide.LastIndexOf([char]10,$guide.LastIndexOf('](../engineering/')))
[IO.File]::WriteAllText((Join-Path $dest 'GUIDE.md'),$guide)
$images=New-Item -ItemType Directory -Path (Join-Path $dest 'images')
foreach($file in 'dual-layout.png','dual-narrow.png','wave-box-zoom.png','html-report.png'){
  Copy-Item -LiteralPath (Join-Path $repo "docs/images/guide/$file") -Destination $images.FullName
}
$exe=Join-Path $dest 'dig-writer.exe'
$hash=(Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash
if($hash -ne (Get-FileHash -LiteralPath (Join-Path $bin 'dig-writer.exe')).Hash){throw 'Copy verification failed'}
[IO.File]::WriteAllText((Join-Path $dest 'SHA256SUMS.txt'),"$hash  dig-writer.exe")
Write-Output "$exe $hash"
