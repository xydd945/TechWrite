# Keep the benchmark's throwaway user profiles separate from its evidence.
# Reused by local test and packaging scripts. Not loaded by the installed product.
function Assert-WorkbenchSpace([string]$Root, [long]$MinimumBytes = 20GB) {
  $volume = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($Root))
  if ($volume.AvailableFreeSpace -lt $MinimumBytes) {
    $free = [math]::Round($volume.AvailableFreeSpace / 1GB, 1)
    throw "Test stopped to protect disk space on $($volume.Name). $free GiB available, reserve $($MinimumBytes / 1GB) GiB."
  }
}

function Get-WorkbenchProfileDirectory([string]$Root, [string]$Name) {
  if ($Name -notmatch '^[a-zA-Z0-9_-]+$') { throw 'Invalid test profile name' }
  $path = (Resolve-Path -LiteralPath $Root).ProviderPath
  foreach ($part in @('.tmp-workbench','profiles',$Name)) {
    $path = Join-Path $path $part
    if (!(Test-Path -LiteralPath $path)) { continue }
    $item = Get-Item -LiteralPath $path -Force
    if (!$item.PSIsContainer -or $item.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint) -or
        $item.FullName -ne $path -or (Resolve-Path -LiteralPath $path).ProviderPath -ne $path) {
      throw "Unsafe benchmark directory $path"
    }
  }
  return $path
}

function New-WorkbenchProfile([string]$Root, [string]$Name) {
  $path = Get-WorkbenchProfileDirectory $Root $Name
  if (!(Test-Path -LiteralPath $path)) {
    New-Item -Path $path -ItemType Directory -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $path '.bench-owner'), "DigWriter WebView2 fixture v1 $Name")
  } elseif (!(Test-Path -LiteralPath (Join-Path $path '.bench-owner') -PathType Leaf) -or
      [IO.File]::ReadAllText((Join-Path $path '.bench-owner')) -cne "DigWriter WebView2 fixture v1 $Name") {
    throw "This profile is not owned by the test runner. Choose a new name."
  }
  return $path
}

function Remove-WorkbenchProfile([string]$Root, [string]$Name) {
  $path = Get-WorkbenchProfileDirectory $Root $Name
  $marker = Join-Path $path '.bench-owner'
  if (!(Test-Path -LiteralPath $marker -PathType Leaf) -or
      [IO.File]::ReadAllText($marker) -cne "DigWriter WebView2 fixture v1 $Name") {
    return # Never remove profiles which predate ownership tracking.
  }
  # Win32 PowerShell's recursive provider can truncate long WebView2 cache
  # paths. Enumerate with .NET extended paths and leave the owner marker in
  # place until all verified descendants have gone. Never follow junctions.
  $native = $path
  if ($env:OS -eq 'Windows_NT') {
    if($path.StartsWith('\\')){$native='\\?\UNC\'+$path.Substring(2)}
    else {$native='\\?\'+$path}
  }
  # WebView can release BrowserMetrics several seconds after the host exits.
  # Revalidate the owner marker and paths on every attempt.
  for ($attempt=0; $attempt -lt 12; $attempt++) {
    try {
      $path=Get-WorkbenchProfileDirectory $Root $Name
      if(!(Test-Path -LiteralPath $path)){return}
      if([IO.File]::ReadAllText($marker) -cne "DigWriter WebView2 fixture v1 $Name") {
        throw 'Unexpected test directory owner'
      }
      $pending=[Collections.Generic.Stack[string]]::new()
      $folders=[Collections.Generic.Stack[string]]::new()
      $files=[Collections.Generic.List[string]]::new()
      $pending.Push($native)
      while ($pending.Count) {
        $folder=$pending.Pop()
        foreach($item in [IO.Directory]::EnumerateFileSystemEntries($folder)) {
          if(!$item.StartsWith($native+'\',[StringComparison]::OrdinalIgnoreCase) -and $env:OS -eq 'Windows_NT'){
            throw 'Unexpected cache path'
          }
          $flags=[IO.File]::GetAttributes($item)
          if($flags.HasFlag([IO.FileAttributes]::ReparsePoint)) {
            throw "Retaining profile containing a link. Inspect $path"
          }
          if ($flags.HasFlag([IO.FileAttributes]::Directory)){
            $folders.Push($item)
            $pending.Push($item)
          } elseif ($item -ne [IO.Path]::Combine($native,'.bench-owner')){
            $files.Add($item)
          }
        }
      }
      foreach($file in $files) {
        $flags=[IO.File]::GetAttributes($file)
        if($flags.HasFlag([IO.FileAttributes]::ReadOnly)){
          [IO.File]::SetAttributes($file,($flags -band (-bnot [IO.FileAttributes]::ReadOnly)))
        }
        [IO.File]::Delete($file)
      }
      while($folders.Count){[IO.Directory]::Delete($folders.Pop(),$false)}
      [IO.File]::Delete($marker)
      [IO.Directory]::Delete($path,$false)
      return
    } catch {
      if ($attempt -eq 11){throw}
      Start-Sleep -Milliseconds ([Math]::Min(1250,250*($attempt+1)))
    }
  }
}
