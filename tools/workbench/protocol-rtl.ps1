param([switch]$Fst, [switch]$WriteFixture)
$ErrorActionPreference='Stop'
$repo=(Resolve-Path -LiteralPath "$PSScriptRoot\..\..").Path
. "$PSScriptRoot\storage.ps1"
Assert-WorkbenchSpace $repo 28GB
$label='hw-rtl-'+[guid]::NewGuid().ToString('N')
$msys=Join-Path $env:LOCALAPPDATA 'DigWriterTools\msys64'
$bash=Join-Path $msys 'usr\bin\bash.exe'
if(!(Test-Path -LiteralPath $bash)){throw 'Run tools/setup-hdl.ps1 first'}
$dir=New-WorkbenchProfile $repo $label
$prior=@($env:MSYSTEM,$env:HOME,$env:CHERE_INVOKING)
Push-Location -LiteralPath $dir
try {
  $env:MSYSTEM='UCRT64'; $env:HOME='/home/digwriter'; $env:CHERE_INVOKING='1'
  foreach($name in @('atlas_top','atlas_csr','capture_lane')){
    Copy-Item -LiteralPath "$repo\docs\example\Atlas\rtl\$name.sv" -Destination $dir
  }
  $top=[IO.File]::ReadAllText("$repo\docs\example\Protocols\tb_capture.sv")
  $trace='--trace-vcd'
  $file='capture.vcd'
  if($Fst){$trace='--trace-fst'; $file='capture.fst'; $top=$top.Replace('capture.vcd',$file)}
  [IO.File]::WriteAllText("$dir\tb_capture.sv",$top)
  & $bash -lc "verilator --version && verilator --binary --timing --timescale 1ns/1ns -j 2 $trace --top-module tb_capture tb_capture.sv atlas_top.sv atlas_csr.sv capture_lane.sv && ./obj_dir/Vtb_capture"
  if($LASTEXITCODE -or !(Test-Path -LiteralPath $file)){throw 'Verilator fixture failed'}
  if($WriteFixture){
    Copy-Item -LiteralPath $file -Destination "$repo\docs\example\Protocols\$file"
  }
} finally {
  Pop-Location
  $env:MSYSTEM,$env:HOME,$env:CHERE_INVOKING=$prior
  Remove-WorkbenchProfile $repo $label
}
