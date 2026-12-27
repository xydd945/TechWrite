param([switch]$WriteFixture)
$ErrorActionPreference='Stop'
$repo=(Resolve-Path -LiteralPath "$PSScriptRoot\..\..").Path
. "$PSScriptRoot\storage.ps1"
Assert-WorkbenchSpace $repo 28GB
$label='hw-state-'+[guid]::NewGuid().ToString('N')
$bash=Join-Path $env:LOCALAPPDATA 'DigWriterTools\msys64\usr\bin\bash.exe'
if(!(Test-Path -LiteralPath $bash)){throw 'Run tools/setup-hdl.ps1 first'}
$dir=New-WorkbenchProfile $repo $label
$prior=@($env:MSYSTEM,$env:HOME,$env:CHERE_INVOKING)
Push-Location -LiteralPath $dir
try {
  $env:MSYSTEM='UCRT64'; $env:HOME='/home/digwriter'; $env:CHERE_INVOKING='1'
  Copy-Item -LiteralPath "$repo\docs\example\StateMachine\monitor.sv" -Destination $dir
  & $bash -lc 'verilator --version && verilator --binary --timing --timescale 1ns/1ns -j 2 --trace-vcd --top-module tb_monitor monitor.sv && ./obj_dir/Vtb_monitor'
  if($LASTEXITCODE -or !(Test-Path -LiteralPath 'monitor.vcd')){throw 'FSM sample failed'}
  if($WriteFixture){Copy-Item -LiteralPath 'monitor.vcd' -Destination "$repo\docs\example\StateMachine\monitor.vcd"}
} finally {
  Pop-Location
  $env:MSYSTEM,$env:HOME,$env:CHERE_INVOKING=$prior
  Remove-WorkbenchProfile $repo $label
}
