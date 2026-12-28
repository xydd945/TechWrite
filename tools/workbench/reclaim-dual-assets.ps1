# Reclaim only exact copies of large repository assets in completed test
# snapshots. Leave test executables, user data, logs and changed files alone.
param([Parameter(Mandatory)][ValidatePattern('^[a-z][a-z0-9-]{0,35}$')][string]$Label,[switch]$Apply)
$ErrorActionPreference='Stop'
$repo=(Resolve-Path -LiteralPath "$PSScriptRoot/../..").ProviderPath
$build=Join-Path $repo '.tmp-build'
$stage=Join-Path $build ('dual-'+$Label)
function Assert-DwSnapshotFolder([string]$Dir){
  $item=Get-Item -LiteralPath $Dir -Force
  if(!$item.PSIsContainer -or $item.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint) -or
      $item.FullName -ne $Dir -or (Resolve-Path -LiteralPath $Dir).ProviderPath -ne $Dir){throw "Unexpected snapshot folder $Dir"}
}
Assert-DwSnapshotFolder $build
Assert-DwSnapshotFolder $stage
$marker=Get-Item -LiteralPath (Join-Path $stage '.owner') -Force
if($marker.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint) -or
   [IO.File]::ReadAllText($marker.FullName) -cne "DigWriter dual build $Label"){throw 'Snapshot ownership missing'}
if(!(Test-Path -LiteralPath (Join-Path $stage 'bin/dig-writer.exe') -PathType Leaf)){throw 'Incomplete snapshot'}
$size=0L
$count=0
foreach($rel in 'ui/vendor','ui/assets','src-tauri/resources'){
  $folder=$stage
  foreach($part in $rel.Split('/')){
    $folder=Join-Path $folder $part
    Assert-DwSnapshotFolder $folder
  }
  $stack=[Collections.Generic.Stack[string]]::new()
  $stack.Push($folder)
  while($stack.Count){
    $dir=$stack.Pop()
    Assert-DwSnapshotFolder $dir
    foreach($f in Get-ChildItem -LiteralPath $dir -Force){
      if($f.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)){continue}
      if($f.PSIsContainer){$stack.Push($f.FullName);continue}
      if($f.Length -lt 64KB){continue}
      $absolute=(Resolve-Path -LiteralPath $f.FullName).ProviderPath
      if(!$absolute.StartsWith($folder+[IO.Path]::DirectorySeparatorChar) -or $absolute -ne $f.FullName){throw 'Unexpected staged file'}
      $source=Join-Path $repo $absolute.Substring($stage.Length+1)
      if(!(Test-Path -LiteralPath $source -PathType Leaf)){continue}
      if((Get-FileHash -LiteralPath $source).Hash -ne (Get-FileHash -LiteralPath $absolute).Hash){continue}
      $size+=$f.Length
      $count++
      if($Apply){Remove-Item -LiteralPath $absolute}
    }
  }
}
Write-Output "Snapshot $Label verified identical asset copies: $count files ($size bytes), reclaimed=$Apply"
