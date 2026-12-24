<#
  Build the DigWriter installer with Inno Setup 7 (ISCC).
  Usage:
    tools\build-inno.ps1            # production build (lzma2) -> dist\DigWriter_<ver>_x64-setup.exe
    tools\build-inno.ps1 -Fast      # fast test build (zip) -> .tmp-build\DigWriter_<ver>_x64-setup.exe
  Requires: src-tauri\target\release\dig-writer.exe + src-tauri\resources\* already built.
#>
param(
  [switch]$Fast,
  [string]$SourceRoot = "",
  [string]$OutputDir = "",
  [string]$IsccPath = ""
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$iss = Join-Path $root 'src-tauri\inno\DigWriter.iss'
if (-not (Test-Path $iss)) { throw "ISS script not found: $iss" }

if (-not $SourceRoot) { $SourceRoot = Join-Path $root 'src-tauri\target\release' }
if (-not $OutputDir) {
  if ($Fast) { $OutputDir = Join-Path $root '.tmp-build' } else { $OutputDir = Join-Path $root 'dist' }
}
New-Item -ItemType Directory -Force $OutputDir | Out-Null

# Version check: the ISS version must match Cargo.toml so the asset name matches the app version.
$cargo = Get-Content (Join-Path $root 'src-tauri\Cargo.toml') -Raw -Encoding UTF8
if ($cargo -notmatch '(?m)^version\s*=\s*"([^"]+)"') { throw 'Cannot read version from src-tauri\Cargo.toml' }
$cargoVer = $Matches[1]
$issVer = (Select-String -Path $iss -Pattern '#define MyAppVersion\s+"([^"]+)"').Matches[0].Groups[1].Value
if ($cargoVer -ne $issVer) { throw "Version mismatch: Cargo.toml=$cargoVer, DigWriter.iss=$issVer" }

$exe = Join-Path $SourceRoot 'dig-writer.exe'
if (-not (Test-Path $exe)) { throw "Release binary not found: $exe (run tauri build first)" }
foreach ($res in @('resources\digwriter-server', 'resources\billion-context', 'resources\ai-tools')) {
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

$isccArgs = @(
  "/DSourceRoot=$SourceRoot",
  "/DOutputDir=$OutputDir"
)
if ($Fast) { $isccArgs += '/DFAST_TEST=1' }
$isccArgs += $iss
Write-Host "ISCC: $IsccPath"
Write-Host "Version: $cargoVer$(if ($Fast) { ' (fast)' })"
& $IsccPath @isccArgs | ForEach-Object { Write-Host $_ }
if ($LASTEXITCODE -ne 0) { throw "ISCC failed with exit code $LASTEXITCODE" }

$out = Join-Path $OutputDir ("DigWriter_{0}_x64-setup.exe" -f $cargoVer)
if (-not (Test-Path $out)) { throw "Expected installer not produced: $out" }
$size = (Get-Item $out).Length
Write-Host ("Built: {0} ({1:N0} bytes, {2:N2} MB)" -f $out, $size, ($size / 1MB))
