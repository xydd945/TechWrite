# Build one verified local preview with a separate installer identity.
param([string]$IsccPath='', [switch]$PrepareOnly, [switch]$EngineeringPreview)
$ErrorActionPreference='Stop'
$repo=(Resolve-Path -LiteralPath "$PSScriptRoot/../..").Path
. "$PSScriptRoot/storage.ps1"
Assert-WorkbenchSpace $repo 28GB
$version=(Get-Content -Raw -Encoding UTF8 -LiteralPath "$repo/src-tauri/tauri.conf.json"|ConvertFrom-Json).version
$edition=if($EngineeringPreview){'Engineering'}else{'Wave'}
$selector=@()
if($EngineeringPreview){$selector+='--engineering'}
$preview= & node "$PSScriptRoot/wave-setup.cjs" directory @selector
if($LASTEXITCODE){throw 'Invalid trial output path'}
$launcher=Join-Path $repo 'src-tauri/inno/launcher'
$target=Join-Path $repo ('.tmp-build/'+$edition.ToLowerInvariant()+'-installer-target')
$staging=Join-Path $target 'package'
if(!$IsccPath){
  $candidates=@($env:ISCC,"$env:LOCALAPPDATA\Programs\Inno Setup 7\ISCC.exe",
    "$env:ProgramFiles\Inno Setup 7\ISCC.exe","${env:ProgramFiles(x86)}\Inno Setup 7\ISCC.exe")
  $IsccPath=$candidates |Where-Object {$_ -and (Test-Path -LiteralPath $_ -PathType Leaf)}|Select-Object -First 1
}
if(!$IsccPath){throw 'Cannot find Inno Setup 7'}
& node "$PSScriptRoot/wave-setup.cjs" stage @selector
if($LASTEXITCODE){throw 'Trial staging failed'}
if($PrepareOnly){return}
$source=Join-Path $repo ("src-tauri/inno/"+$edition+"Preview.iss")
& $IsccPath "/DSourceRoot=$preview" "/DOutputDir=$staging" '/Q' $source
if($LASTEXITCODE){throw 'Could not build the trial installation engine'}
Assert-WorkbenchSpace $repo 22GB
$previousEngine=$env:DIGWRITER_ENGINE
try{
  $env:DIGWRITER_ENGINE=Join-Path $staging 'engine.exe'
  $feature=$edition.ToLowerInvariant()+'-preview'
  & cargo build --release --locked --offline --features $feature --manifest-path "$launcher/Cargo.toml" --target-dir $target
  if($LASTEXITCODE){throw 'Could not embed the trial engine'}
  $info=(Get-Item -LiteralPath "$target/release/digwriter-setup.exe").VersionInfo
  if($info.InternalName -cne "DigWriter.$($edition)CardSetup" -or $info.FileVersion -ne $version -or $info.ProductName -cne "DigWriter $edition Preview"){
    throw 'Wrong preview identity'
  }
  & node "$PSScriptRoot/wave-setup.cjs" finish @selector
  if($LASTEXITCODE){throw 'Could not verify and write the trial setup package'}
}finally{$env:DIGWRITER_ENGINE=$previousEngine}
