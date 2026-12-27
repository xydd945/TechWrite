$ErrorActionPreference='Stop'
$repo=(Resolve-Path -LiteralPath "$PSScriptRoot\..\..").Path
. "$PSScriptRoot\storage.ps1"
Assert-WorkbenchSpace $repo 28GB
$label='hw-expr-'+[guid]::NewGuid().ToString('N')
$bash=Join-Path $env:LOCALAPPDATA 'DigWriterTools\msys64\usr\bin\bash.exe'
if(!(Test-Path -LiteralPath $bash)){throw 'Run tools/setup-hdl.ps1 first'}
$dir=New-WorkbenchProfile $repo $label
$prior=@($env:MSYSTEM,$env:HOME,$env:CHERE_INVOKING)
Push-Location -LiteralPath $dir
try {
  $env:MSYSTEM='UCRT64'; $env:HOME='/home/digwriter'; $env:CHERE_INVOKING='1'
  Copy-Item -LiteralPath "$PSScriptRoot\expression-reference.sv" -Destination $dir
  & $bash -lc 'verilator --version && verilator --binary -j 2 --top-module expression_reference expression-reference.sv && ./obj_dir/Vexpression_reference >reference.out'
  if($LASTEXITCODE -or !(Test-Path -LiteralPath 'reference.out')){throw 'Expression reference failed'}
  node "$PSScriptRoot\expression-reference.cjs"
  if($LASTEXITCODE){throw 'Expression mismatch'}
} finally {
  Pop-Location
  $env:MSYSTEM,$env:HOME,$env:CHERE_INVOKING=$prior
  Remove-WorkbenchProfile $repo $label
}
