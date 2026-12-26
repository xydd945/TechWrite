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
