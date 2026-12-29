# Run two isolated optimized builds against identical generated inputs.
# Create the shared VCD first with node tools/workbench/wave-input.cjs board1g.
param(
  [Parameter(Mandatory)][ValidatePattern('^wavepreview[a-z0-9]{1,24}$')][string]$Baseline,
  [Parameter(Mandatory)][ValidatePattern('^wavepreview[a-z0-9]{1,24}$')][string]$Candidate,
  [ValidateRange(1,12)][int]$Rounds=3,
  [switch]$PackagedCandidate
)
$ErrorActionPreference='Stop'
. "$PSScriptRoot/storage.ps1"
$repo=(Resolve-Path -LiteralPath "$PSScriptRoot/../..").ProviderPath
Assert-WorkbenchSpace $repo 28GB
if($Baseline -eq $Candidate){throw 'Select two different builds'}
Push-Location -LiteralPath $repo
try{
  $entries=@{}
  $checks=@{'load-profile'='load-profile.json';'wave-dense'='wave-dense.json';'wave-large'='large-progress.json'}
  $hashes=@{}
  foreach($build in @($Baseline,$Candidate)){
    $stage=Join-Path $repo ('.tmp-build/dual-'+$build)
    if([IO.File]::ReadAllText((Join-Path $stage '.owner')) -cne ('DigWriter dual build '+$build)){throw 'Unknown test build'}
    $hashes[$build]=(Get-FileHash -LiteralPath (Join-Path $stage 'bin/dig-writer.exe')).Hash.ToLowerInvariant()
    $entries[$build]=@()
  }
  if($hashes[$Baseline] -eq $hashes[$Candidate]){throw 'Both executables are identical'}
  $inputName='.tmp-workbench/wave-fixtures-v1/board1g'
  $fixture=Get-Content -Raw -Encoding UTF8 -LiteralPath ($inputName+'.json')|ConvertFrom-Json
  if($fixture.bytes -ne 1GB -or $fixture.sha256 -ne (Get-FileHash -LiteralPath ($inputName+'.vcd')).Hash){throw 'Unexpected test input'}
  $output=New-Item -ItemType Directory -Path ('.tmp-workbench/results/series-'+[guid]::NewGuid().ToString('N').Substring(0,10))
  Write-Output ('Results: '+$output.FullName)
  $oldCheck=$env:DW_DUAL_CHECK
  $oldVerify=$env:DW_VERIFY_PREVIEW_PACKAGE
  $oldPlot=$env:DW_VERIFY_SPECTRAL_DETAILS
  $oldProfile=$env:DW_UI_TEST_PROFILE
  $env:DW_VERIFY_SPECTRAL_DETAILS='1'
  try{
    for($r=1;$r -le $Rounds;$r++){
      $order=if($r%2){@($Baseline,$Candidate)}else{@($Candidate,$Baseline)}
      foreach($build in $order){
        $env:DW_VERIFY_PREVIEW_PACKAGE=if($PackagedCandidate -and $build -eq $Candidate){'1'}else{'0'}
        $result=[ordered]@{round=$r}
        foreach($test in @('load-profile','wave-dense','wave-large')){
          Assert-WorkbenchSpace $repo 28GB
          $env:DW_DUAL_CHECK=$test
          $stem=Join-Path $output.FullName "$build-$r-$test"
          $source=Join-Path $repo ('.tmp-workbench/results/dual-'+$build+'/'+$checks[$test])
          $begin=[DateTime]::UtcNow
          & "$PSScriptRoot/dual-desktop.ps1" -Label $build *> ($stem+'.log')
          if((Get-Item -LiteralPath $source).LastWriteTimeUtc -lt $begin){throw "Missing measurement for $test"}
          $result[$test]=Get-Content -Raw -LiteralPath $source -Encoding UTF8|ConvertFrom-Json
          Write-Output "Round $r / $build / $test passed"
        }
        $entries[$build]+=$result
        $summary=[ordered]@{
          schema='digwriter-wave-browse/1';baseline=$Baseline;candidate=$Candidate
          rounds=$Rounds;packaged=[bool]$PackagedCandidate;executableSha256=$hashes
          vcdSha256=$fixture.sha256;results=$entries
        }
        $summary|ConvertTo-Json -Depth 18|Set-Content -LiteralPath (Join-Path $output.FullName 'results.json') -Encoding utf8
      }
    }
  }finally{
    $env:DW_DUAL_CHECK=$oldCheck
    $env:DW_VERIFY_PREVIEW_PACKAGE=$oldVerify
    $env:DW_VERIFY_SPECTRAL_DETAILS=$oldPlot
    $env:DW_UI_TEST_PROFILE=$oldProfile
  }
}finally{Pop-Location}
