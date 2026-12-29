<#
  Build the DigWriter WebView2 wizard with an embedded Inno Setup 7 engine.
  Usage:
    tools\build-inno.ps1            # production build (lzma2) -> dist\DigWriter_<ver>_x64-setup.exe
    tools\build-inno.ps1 -Fast      # fast test build (zip) -> .tmp-build\DigWriter_<ver>_x64-setup.exe
  Requires: the release app, its resources, Rust/MSVC, Inno Setup and the locked Node tools.
#>
param(
  [switch]$Fast,
  [string]$SourceRoot = "",
  [string]$OutputDir = "",
  [string]$IsccPath = ""
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'workbench\storage.ps1')
Assert-WorkbenchSpace $root 28GB
$iss = Join-Path $root 'src-tauri\inno\DigWriter.iss'
if (-not (Test-Path $iss)) { throw "ISS script not found: $iss" }

if (-not $SourceRoot) { $SourceRoot = Join-Path $root 'src-tauri\target\release' }
if (-not $OutputDir) {
  if ($Fast) { $OutputDir = Join-Path $root '.tmp-build' } else { $OutputDir = Join-Path $root 'dist' }
}
New-Item -ItemType Directory -Force $OutputDir | Out-Null
$launcher = Join-Path $root 'src-tauri\inno\launcher'
$staging = Join-Path $launcher 'target\package'
New-Item -ItemType Directory -Force $staging | Out-Null

# Version check: the ISS version must match Cargo.toml so the asset name matches the app version.
$cargo = Get-Content (Join-Path $root 'src-tauri\Cargo.toml') -Raw -Encoding UTF8
if ($cargo -notmatch '(?m)^version\s*=\s*"([^"]+)"') { throw 'Cannot read version from src-tauri\Cargo.toml' }
$cargoVer = $Matches[1]
$issVer = (Select-String -Path $iss -Pattern '#define MyAppVersion\s+"([^"]+)"').Matches[0].Groups[1].Value
if ($cargoVer -ne $issVer) { throw "Version mismatch: Cargo.toml=$cargoVer, DigWriter.iss=$issVer" }

$exe = Join-Path $SourceRoot 'dig-writer.exe'
if (-not (Test-Path $exe)) { throw "Release binary not found: $exe (run tauri build first)" }
foreach ($res in @('resources\digwriter-server', 'resources\billion-context', 'resources\ai-tools', 'resources\xserver', 'resources\xorg')) {
  if (-not (Test-Path (Join-Path $root ("src-tauri\" + $res)))) { throw "Missing resource folder: src-tauri\$res" }
}

if (-not $IsccPath) {
  $candidates = @(
    $env:ISCC,
    (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 7\ISCC.exe'),
    'C:\Program Files\Inno Setup 7\ISCC.exe',
    (Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 7\ISCC.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe'),
    'C:\Program Files (x86)\Inno Setup 6\ISCC.exe'
  )
  foreach ($c in $candidates) { if ($c -and (Test-Path $c)) { $IsccPath = $c; break } }
}
if (-not $IsccPath) { throw 'ISCC.exe (Inno Setup 7) not found. Install Inno Setup 7 or pass -IsccPath.' }

# Stage only the known, verified offline pack outside the binary source tree.
& node (Join-Path $PSScriptRoot 'installer-avatars.cjs') stage
if ($LASTEXITCODE -ne 0) { throw 'Failed to stage the approved offline models' }

# Generate the guide from reviewed materials for this build, never from dist.
& node (Join-Path $PSScriptRoot 'handbook\build.cjs') --installer
if ($LASTEXITCODE -ne 0) { throw 'Handbook build failed. Run npm.cmd ci --prefix tools --ignore-scripts first.' }
Assert-WorkbenchSpace $root 22GB
$isccArgs = @(
  "/DSourceRoot=$SourceRoot",
  "/DOutputDir=$staging"
  "/Q"
)
if ($Fast) { $isccArgs += '/DFAST_TEST=1' }
$isccArgs += $iss
Write-Host "ISCC: $IsccPath"
Write-Host "Version: $cargoVer$(if ($Fast) { ' (fast)' })"
& $IsccPath @isccArgs | ForEach-Object { Write-Host $_ }
if ($LASTEXITCODE -ne 0) { throw "ISCC failed with exit code $LASTEXITCODE" }

$out = Join-Path $OutputDir ("DigWriter_{0}_x64-setup.exe" -f $cargoVer)
$previousEngine = $env:DIGWRITER_ENGINE
try {
  # No engine or installation actions in the small desktop preview.
  $env:DIGWRITER_ENGINE = $null
  & cargo build --release --locked --manifest-path (Join-Path $launcher 'Cargo.toml') --target-dir (Join-Path $launcher 'target')
  if ($LASTEXITCODE -ne 0) { throw "Preview build failed with exit code $LASTEXITCODE" }
  Copy-Item -LiteralPath (Join-Path $launcher 'target\release\digwriter-setup.exe') -Destination (Join-Path $staging 'DigWriter-Preview.exe') -Force
  Assert-WorkbenchSpace $root 22GB
  $env:DIGWRITER_ENGINE = Join-Path $staging 'engine.exe'
  & cargo build --release --locked --manifest-path (Join-Path $launcher 'Cargo.toml') --target-dir (Join-Path $launcher 'target')
  if ($LASTEXITCODE -ne 0) { throw "Wizard build failed with exit code $LASTEXITCODE" }
  $built = Join-Path $launcher 'target\release\digwriter-setup.exe'
  & (Join-Path $PSScriptRoot 'check-installer.ps1') -Path $built -Version $cargoVer
  if (!$Fast) {
    & node (Join-Path $PSScriptRoot 'installer-avatars.cjs') record $built
    if ($LASTEXITCODE -ne 0) { throw 'Offline model packaging check failed' }
  }
  Copy-Item -LiteralPath $built -Destination $out -Force
  Write-Host "Desktop preview: $staging\DigWriter-Preview.exe"
  Write-Host "Browser preview: $staging\preview.html"
} finally {
  $env:DIGWRITER_ENGINE = $previousEngine
}
if (-not (Test-Path $out)) { throw "Expected installer not produced: $out" }
$size = (Get-Item $out).Length
Write-Host ("Built: {0} ({1:N0} bytes, {2:N2} MB)" -f $out, $size, ($size / 1MB))
