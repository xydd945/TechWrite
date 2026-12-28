param([string]$Label='baseline',[int]$Count=10,[int]$Repeats=1)
$ErrorActionPreference='Stop'
. "$PSScriptRoot/storage.ps1"
$base=(Resolve-Path "$PSScriptRoot/../..").Path
Assert-WorkbenchSpace $base 22GB
Push-Location $base
try {
  for($i=0;$i -lt $Repeats;$i++){
    $name='dw-dual-'+[guid]::NewGuid().ToString('N').Substring(0,10)
    $env:DW_UI_TEST_PROFILE=New-WorkbenchProfile $base $name
    try {
      node tools/workbench/dual-desktop.cjs $Label $Count
      if($LASTEXITCODE){throw "Desktop checks failed for $Label"}
    }finally{Remove-WorkbenchProfile $base $name}
  }
}finally{Pop-Location}
