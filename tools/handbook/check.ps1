# Check only the generated book, with a new Edge profile and no external resources.
param (
  [ValidatePattern('^[a-zA-Z0-9_-]+$')][string]$Label='reader',
  [switch]$Dist,
  [switch]$Cards
)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).ProviderPath
. (Join-Path $root 'tools\workbench\storage.ps1')
Assert-WorkbenchSpace $root 22GB
$id='guide-'+[guid]::NewGuid().ToString('N')
$dir=New-WorkbenchProfile $root $id
try {
  if($Cards) {
    if($Dist){throw 'Select either the launcher preview or the distributed reader'}
    # Ask Cargo for the current HTML. A previous dist may have the same
    # numeric version and a different logo, styling or interaction script.
    Assert-WorkbenchSpace $root 28GB
    $launcher=Join-Path $root 'src-tauri\inno\launcher'
    $target=Join-Path $launcher 'target'
    $old=$env:DIGWRITER_ENGINE
    try {
      $env:DIGWRITER_ENGINE=$null
      $lines=& cargo build --offline --locked --release --message-format json --manifest-path (Join-Path $launcher 'Cargo.toml') --target-dir $target
      if($LASTEXITCODE){throw 'Preview build failed'}
    } finally {$env:DIGWRITER_ENGINE=$old}
    $previews=@(foreach($line in $lines) {
      $item=$line |ConvertFrom-Json
      if($item.reason -eq 'build-script-executed' -and $item.out_dir) {
        $file=Join-Path $item.out_dir 'wizard.html'
        if(Test-Path -LiteralPath $file -PathType Leaf){(Resolve-Path -LiteralPath $file).ProviderPath}
      }
    })
    if($previews.Count -ne 1 -or !$previews[0].StartsWith($target+'\',[StringComparison]::OrdinalIgnoreCase)) {
      throw 'Missing or ambiguous Cargo preview'
    }
    Copy-Item -LiteralPath $previews[0] -Destination (Join-Path $dir 'preview.html')
  }
  $variant=if($Cards){'--cards'}elseif($Dist){'--dist'}else{'--fixture'}
  & node (Join-Path $PSScriptRoot 'check-browser.cjs') $id $Label $variant
  if($LASTEXITCODE){throw 'Offline book check failed'}
} finally {
  Remove-WorkbenchProfile $root $id
}
