# Keep the benchmark's throwaway user profiles separate from its evidence.
# This script is dot-sourced by run.ps1, never by the product.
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
  # Inspect entries without descending into junctions. The legacy Windows
  # PowerShell recursive provider is unsafe on directories containing links.
  $stack = [Collections.Generic.Stack[IO.DirectoryInfo]]::new()
  $stack.Push([IO.DirectoryInfo]::new($path))
  while ($stack.Count) {
    $folder = $stack.Pop()
    foreach ($item in $folder.EnumerateFileSystemInfos()) {
      if ($item.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
        throw "Retaining profile containing a link. Inspect $path"
      }
      if ($item -is [IO.DirectoryInfo]) { $stack.Push($item) }
    }
  }
  # WebView2 may still be flushing its cache just after the app exits.
  for ($i = 0; $i -lt 8; $i++) {
    try {
      [IO.Directory]::Delete($path,$true)
      return
    } catch {
      if (!(Test-Path -LiteralPath $path)) { return }
      if ($i -eq 7) {
        Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction Stop
        return
      }
      Start-Sleep -Milliseconds 250
    }
  }
}
