# Local, per-user x64 toolchain. Does not change the user or machine PATH.
param([switch]$Check)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT' -or ![Environment]::Is64BitOperatingSystem) {
  throw 'This setup targets Windows x64.'
}
$homeDir = Join-Path $env:LOCALAPPDATA 'DigWriterTools'
$prefix = Join-Path $homeDir 'msys64'
$bash = Join-Path $prefix 'usr\bin\bash.exe'
$volume = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($prefix))
if ($volume.AvailableFreeSpace -lt 8GB) { throw 'Keep 8 GiB free for toolchain installation and test builds.' }
if ($Check -and !(Test-Path -LiteralPath $bash -PathType Leaf)) { throw "Missing $bash" }
if (Test-Path -LiteralPath $prefix) {
  if (!(Test-Path -LiteralPath $bash -PathType Leaf)) { throw "Refusing to replace an existing folder: $prefix" }
  if ((Get-Item -LiteralPath $prefix).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected installation link' }
}
New-Item -ItemType Directory -Force -Path $homeDir | Out-Null
$scratch = Join-Path $homeDir ('check-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $scratch | Out-Null
Push-Location -LiteralPath $scratch
$oldSystem = $env:MSYSTEM
$oldHome = $env:HOME
$oldInvoke = $env:CHERE_INVOKING
try {
  $env:MSYSTEM = 'UCRT64'
  $env:HOME = '/home/digwriter'
  $env:CHERE_INVOKING = '1'
  if (!(Test-Path -LiteralPath $bash)) {
    # Archive digest matches the msys2/msys2-installer release 2026-12-16.
    $url = 'https://repo.msys2.org/distrib/x86_64/msys2-base-x86_64-20261216.tar.zst'
    $sha = '141780c768fa7eaa8c31a50edd48cbcf3190380248423379694d7c0a445dba43'
    curl.exe --proto '=https' --proto-redir '=https' -fLsS --retry 2 --max-time 300 $url -o base.tar.zst
    if ($LASTEXITCODE -or (Get-FileHash -LiteralPath base.tar.zst -Algorithm SHA256).Hash -ne $sha) { throw 'Unexpected MSYS2 archive' }
    node -e "const fs=require('fs');fs.writeFileSync('base.tar',require('node:zlib').zstdDecompressSync(fs.readFileSync('base.tar.zst')))"
    if ($LASTEXITCODE) { throw 'Extraction requires Node 24 with Zstandard support.' }
    tar.exe -xf base.tar -C $homeDir
    if ($LASTEXITCODE) { throw 'Cannot extract MSYS2.' }
    & $bash -lc 'true'
    if ($LASTEXITCODE) { throw 'MSYS2 initialization failed.' }
  }
  if (!$Check) {
    & $bash -lc 'pacman -Sy --needed --noconfirm make perl mingw-w64-ucrt-x86_64-verilator mingw-w64-ucrt-x86_64-gcc mingw-w64-ucrt-x86_64-libatomic mingw-w64-ucrt-x86_64-lz4 mingw-w64-ucrt-x86_64-python'
    if ($LASTEXITCODE) { throw 'Cannot install required packages.' }
  }
  'module smoke; initial begin $display("HDL toolchain OK"); $finish; end endmodule' |
    Set-Content -LiteralPath smoke.sv -Encoding ascii
  & $bash -lc 'verilator --version && make --version && verilator --lint-only smoke.sv && verilator --binary -j 2 --top-module smoke smoke.sv && ./obj_dir/Vsmoke'
  if ($LASTEXITCODE) { throw 'Verilator smoke test failed.' }
} finally {
  Pop-Location
  $env:MSYSTEM = $oldSystem
  $env:HOME = $oldHome
  $env:CHERE_INVOKING = $oldInvoke
  $resolved = (Resolve-Path -LiteralPath $scratch).Path
  if ((Split-Path -Parent $resolved) -eq (Resolve-Path -LiteralPath $homeDir).Path -and
      (Split-Path -Leaf $resolved) -match '^check-[0-9a-f]{32}$' -and
      !((Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    Remove-Item -Recurse -Force -LiteralPath $resolved
  }
}
