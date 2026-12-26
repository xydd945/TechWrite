# Tests use new, marker-owned fixture directories only.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'storage.ps1')
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).ProviderPath
function Assert-BenchGuardRejects([scriptblock]$Action) {
  try { & $Action | Out-Null }
  catch { return }
  throw 'The requested test guard did not reject an invalid operation'
}
Assert-BenchGuardRejects { Assert-WorkbenchSpace $root ([long]::MaxValue) }
foreach ($invalid in '..','..\\test','X:','a/b','.','') {
  Assert-BenchGuardRejects { Get-WorkbenchProfileDirectory $root $invalid }
}
$name = 'guard-' + [guid]::NewGuid().ToString('N')
$path = New-WorkbenchProfile $root $name
$marker = Join-Path $path '.bench-owner'
$identity = [IO.File]::ReadAllText($marker)
try {
  [IO.File]::WriteAllText($marker, 'unowned')
  Remove-WorkbenchProfile $root $name
  if (!(Test-Path -LiteralPath $marker)) { throw 'Unowned directory was removed' }
  Assert-BenchGuardRejects {New-WorkbenchProfile $root $name}
  [IO.File]::WriteAllText($marker,$identity)
  $part = Join-Path $path 'AtlasProject'
  New-Item -ItemType Directory -Path $part | Out-Null
  [IO.File]::WriteAllText((Join-Path $part 'Board.txt'),'synthetic')
  if ((New-WorkbenchProfile $root $name) -ne $path) { throw 'Cannot reuse a marked directory' }
} finally {
  Remove-WorkbenchProfile $root $name
}
if (Test-Path -LiteralPath $path) { throw 'Test profile not released' }
Remove-WorkbenchProfile $root $name
Write-Output 'PASS reserve, path boundaries, ownership marker, reuse, cleanup and idempotence.'

# Long cache paths and temporarily locked children must preserve the owner.
Assert-WorkbenchSpace $root 22GB
$id='paths-'+[guid]::NewGuid().ToString('N')
$dir=New-WorkbenchProfile $root $id
$marker=Join-Path $dir '.bench-owner'
$base=if($dir.StartsWith('\\')){'\\?\UNC\'+$dir.Substring(2)}else{'\\?\'+$dir}
$child=[IO.Path]::Combine($base,('a'*112),('b'*91))
$cache=[IO.Path]::Combine($child,'sample-cache-index')
$held=Join-Path $dir 'locked.bin'
$stream=$null
try {
  [IO.Directory]::CreateDirectory($child)|Out-Null
  [IO.File]::WriteAllText($cache,'generated cache')
  [IO.File]::SetAttributes($cache,[IO.FileAttributes]::ReadOnly)
  $stream=[IO.File]::Open($held,[IO.FileMode]::CreateNew,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
  $retained=$false
  try {Remove-WorkbenchProfile $root $id} catch {$retained=$true}
  if(!$retained -or !(Test-Path -LiteralPath $marker)){throw 'Owner lost while cache was locked'}
} finally {
  if($stream){$stream.Dispose()}
  Remove-WorkbenchProfile $root $id
}
if(Test-Path -LiteralPath $dir){throw 'Owned profile remains'}
Write-Output "Owner retained on sharing violation. Cleaned $($cache.Length)-character test path."
