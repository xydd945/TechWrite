# Exercise a new, unregistered test payload only. No production setup path or
# installation destination is accepted. Run the release build separately.
param([string]$IsccPath='')
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).ProviderPath
. (Join-Path $PSScriptRoot 'storage.ps1')
Assert-WorkbenchSpace $root 28GB
$release=Join-Path $root 'src-tauri\target\release'
$source=Join-Path $root 'src-tauri\inno'
$launcher=Join-Path $source 'launcher'
$target=Join-Path $launcher 'target'
$staging=Join-Path $target 'package'
if (!(Test-Path -LiteralPath (Join-Path $release 'dig-writer.exe'))) {throw 'Build the release application first'}
if (!$IsccPath) {
  $cmd=@($env:ISCC, "$env:LOCALAPPDATA\Programs\Inno Setup 7\ISCC.exe",
    "$env:ProgramFiles\Inno Setup 7\ISCC.exe","${env:ProgramFiles(x86)}\Inno Setup 7\ISCC.exe")
  $IsccPath=$cmd|Where-Object {$_ -and (Test-Path -LiteralPath $_ -PathType Leaf)}|Select-Object -First 1
}
if (!$IsccPath) {throw 'Inno Setup 7 not found'}
$id='wiz-'+[guid]::NewGuid().ToString('N').Substring(0,10)
$dir=New-WorkbenchProfile $root $id
$previous=@{TEMP=$env:TEMP;TMP=$env:TMP;DIGWRITER_ENGINE=$env:DIGWRITER_ENGINE}
$proc=$null
try {
  $dest=Join-Path $dir 'test installation'
  $log=Join-Path $dir 'setup.log'
  $temp=Join-Path $dir 'temp'
  New-Item -ItemType Directory -Path $temp |Out-Null
  & node (Join-Path $root 'tools\handbook\build.cjs') --installer
  if($LASTEXITCODE){throw 'Guide generation failed'}
  $extras=@('DigWriter-Guide.html','DigWriter-Licenses.zip')
  foreach($item in $extras) {Copy-Item -LiteralPath (Join-Path $staging $item) -Destination $dir}
  Copy-Item -LiteralPath (Join-Path $staging 'package-resources.iss') -Destination $dir
  $argsForCompiler=@("/DSourceRoot=$release","/DOutputDir=$dir",'/DFAST_TEST=1','/DSMOKE_TEST=1','/Q',(Join-Path $source 'DigWriter.iss'))
  & $IsccPath @argsForCompiler
  if($LASTEXITCODE){throw 'Smoke engine compilation failed'}
  Assert-WorkbenchSpace $root 22GB
  $engine=Join-Path $dir 'engine-smoke.exe'
  if(!(Test-Path -LiteralPath $engine -PathType Leaf)){throw 'Missing test-only payload'}
  $env:DIGWRITER_ENGINE=$engine
  & cargo build --release --locked --offline --manifest-path (Join-Path $launcher 'Cargo.toml') --target-dir $target
  if ($LASTEXITCODE){throw 'Smoke wrapper build failed'}
  $package=Join-Path $dir 'test-wizard.exe'
  Copy-Item -LiteralPath (Join-Path $target 'release\digwriter-setup.exe') -Destination $package
  $info=(Get-Item -LiteralPath $package).VersionInfo
  if($info.InternalName -cne 'DigWriter.CardSmoke'){throw 'Refusing to run a non-test installer'}
  $refused=$false
  try {& (Join-Path $root 'tools\check-installer.ps1') -Path $package -Version $info.FileVersion}
  catch {if($_.Exception.Message -notmatch 'Expected DigWriter card installer'){throw}; $refused=$true}
  if(!$refused){throw 'Release identity check accepted a test package'}
  & node -e "const fs=require('fs');if(!fs.readFileSync(process.argv[1]).includes(fs.readFileSync(process.argv[2])))throw Error('Payload mismatch')" $package $engine
  if($LASTEXITCODE){throw 'Unexpected embedded engine'}
  $env:TEMP=$temp
  $env:TMP=$temp
  $opts=@('/VERYSILENT','/SP-','/NORESTART','/SUPPRESSMSGBOXES',('/DIR="'+$dest+'"'),('/LOG="'+$log+'"'))
  $proc=Start-Process -FilePath $package -ArgumentList $opts -WorkingDirectory $dir -WindowStyle Hidden -PassThru
  if(!$proc.WaitForExit(120000)){throw 'Test engine did not exit in two minutes'}
  if($proc.ExitCode -ne 0){throw "Test engine exit $($proc.ExitCode)"}
  $expect=@{
    'icon.ico'=(Join-Path $root 'src-tauri\icons\icon.ico')
    'dig-writer.exe'=(Join-Path $release 'dig-writer.exe')
  }
  foreach($name in $extras) {$expect[$name]=Join-Path $dir $name}
  $resources=Join-Path $root 'src-tauri\resources'
  $names=Get-Content -LiteralPath (Join-Path $staging 'package-resources.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  foreach ($name in $names) {
    $expect[$name]=Join-Path $resources $name
  }
  if (! (Test-Path -LiteralPath $log -PathType Leaf)) {throw 'Missing installation log'}
  $actual=Get-ChildItem -LiteralPath $dest -Recurse -File -Force
  if($actual|Where-Object { $_.Extension -eq '.log' }) {throw 'Unexpected log included in payload'}
  if($actual.Count -ne $expect.Count){throw "Unexpected installed file count $($actual.Count) vs $($expect.Count)"}
  foreach ($key in $expect.Keys) {
    $a=(Get-FileHash -Algorithm SHA256 -LiteralPath $expect[$key]).Hash
    $b=(Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $dest $key)).Hash
    if($a -ne $b){throw "Installed content differs for $key"}
  }
  if (Get-ChildItem -LiteralPath $temp -Recurse -Filter engine.exe){throw 'Engine extraction not released'}
  Write-Output "Verified silent wizard, $($actual.Count) installed files and refusal by release identity check"
} finally {
  foreach($key in $previous.Keys){[Environment]::SetEnvironmentVariable($key,$previous[$key],'Process')}
  if($proc -and !$proc.HasExited) {Write-Warning "Still running, retained test profile $id"}
  else {Remove-WorkbenchProfile $root $id}
}
