# Build the current verified local wave preview, never a production release.
param([string]$IsccPath='', [switch]$PrepareOnly)
$ErrorActionPreference='Stop'
$repo=(Resolve-Path -LiteralPath "$PSScriptRoot/../..").Path
. "$PSScriptRoot/storage.ps1"
Assert-WorkbenchSpace $repo 28GB
$version=(Get-Content -Raw -Encoding UTF8 -LiteralPath "$repo/src-tauri/tauri.conf.json"|ConvertFrom-Json).version
$preview= & node "$PSScriptRoot/wave-setup.cjs" directory
if($LASTEXITCODE){throw 'Invalid trial output path'}
$launcher=Join-Path $repo 'src-tauri/inno/launcher'
$target=Join-Path $repo '.tmp-build/wave-installer-target'
$staging=Join-Path $target 'package'
if(!$IsccPath){
  $candidates=@($env:ISCC,"$env:LOCALAPPDATA\Programs\Inno Setup 7\ISCC.exe",
    "$env:ProgramFiles\Inno Setup 7\ISCC.exe","${env:ProgramFiles(x86)}\Inno Setup 7\ISCC.exe")
  $IsccPath=$candidates |Where-Object {$_ -and (Test-Path -LiteralPath $_ -PathType Leaf)}|Select-Object -First 1
}
if(!$IsccPath){throw 'Cannot find Inno Setup 7'}
& node "$PSScriptRoot/wave-setup.cjs" stage
if($LASTEXITCODE){throw 'Trial staging failed'}
if($PrepareOnly){return}
$source=Join-Path $repo 'src-tauri/inno/WavePreview.iss'
& $IsccPath "/DSourceRoot=$preview" "/DOutputDir=$staging" '/Q' $source
if($LASTEXITCODE){throw 'Could not build the trial installation engine'}
Assert-WorkbenchSpace $repo 22GB
$previousEngine=$env:DIGWRITER_ENGINE
try{
  $env:DIGWRITER_ENGINE=Join-Path $staging 'engine.exe'
  & cargo build --release --locked --offline --features wave-preview --manifest-path "$launcher/Cargo.toml" --target-dir $target
  if($LASTEXITCODE){throw 'Could not embed the trial engine'}
  $info=(Get-Item -LiteralPath "$target/release/digwriter-setup.exe").VersionInfo
  if($info.InternalName -cne 'DigWriter.WaveCardSetup' -or $info.FileVersion -ne $version -or $info.ProductName -cne 'DigWriter Wave Preview'){
    throw 'Wrong preview identity'
  }
  & node "$PSScriptRoot/wave-setup.cjs" finish
  if($LASTEXITCODE){throw 'Could not verify and write the trial setup package'}
}finally{$env:DIGWRITER_ENGINE=$previousEngine}
