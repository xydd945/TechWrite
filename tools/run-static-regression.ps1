# 运行 tools/test-*.js。日志与汇总写入 .tmp-build/qa。
# 首次运行请在仓库根目录执行 npm.cmd ci --prefix tools --ignore-scripts。
param(
  [ValidateRange(1,86400)][int]$TimeoutSec = 120,
  [string[]]$Only = @()
)
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$qa = Join-Path $root '.tmp-build\qa'
$outDir = Join-Path $qa 'regression'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$modules = @((Join-Path $root 'tools\node_modules'), (Join-Path $root '.tools\node_modules'), $env:NODE_PATH) -join [IO.Path]::PathSeparator
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { Write-Error 'node.exe not found in PATH'; exit 2 }

$files = Get-ChildItem (Join-Path $root 'tools') -Filter 'test-*.js' | Sort-Object Name
if ($Only.Count -gt 0) {
  $missing = @($Only | Where-Object { $_ -notin $files.Name })
  if ($missing.Count) { Write-Error ("未找到测试文件 " + ($missing -join ', ')); exit 2 }
  $files = @($files | Where-Object { $Only -contains $_.Name })
}
if (!$files) { Write-Error '未找到测试文件'; exit 2 }

$rows = @()
foreach ($f in $files) {
  $name = $f.Name
  $log = Join-Path $outDir ($name -replace '\.js$', '.log')
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $node
  $psi.Arguments = '"' + $f.FullName + '"'
  $psi.WorkingDirectory = $root
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true
  $psi.StandardOutputEncoding = [Text.Encoding]::UTF8
  $psi.StandardErrorEncoding = [Text.Encoding]::UTF8
  $psi.EnvironmentVariables['NODE_PATH'] = $modules
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $timedOut = $false
  $p = $null
  try {
    $p = [System.Diagnostics.Process]::Start($psi)
    $outTask = $p.StandardOutput.ReadToEndAsync()
    $errTask = $p.StandardError.ReadToEndAsync()
    if (-not $p.WaitForExit($TimeoutSec * 1000)) {
      $timedOut = $true
      try { $p.Kill() } catch { }
      try { $p.WaitForExit(5000) | Out-Null } catch { }
    }
    try { $stdout = $outTask.Result } catch { $stdout = "" }
    try { $stderr = $errTask.Result } catch { $stderr = "" }
    $code = if ($timedOut) { -1 } else { $p.ExitCode }
  } catch {
    $stdout = ''
    $stderr = 'spawn error: ' + $_.Exception.Message
    $code = -2
  } finally {
    if ($p) { $p.Dispose() }
  }
  $sw.Stop()
  Set-Content -Path $log -Value ($stdout + "`n[stderr]`n" + $stderr) -Encoding UTF8
  $status = if ($timedOut) { 'TIMEOUT' } elseif ($code -eq 0) { 'PASS' } else { 'FAIL' }
  $tail = (($stdout -split "`n") | Where-Object { $_ -match 'PASS=|FAIL=|SUITES=|通过|failed' } | Select-Object -Last 2) -join ' | '
  if ($tail.Length -gt 220) { $tail = $tail.Substring($tail.Length - 220) }
  $rows += [pscustomobject]@{ Suite = $name; Status = $status; ExitCode = $code; Ms = $sw.ElapsedMilliseconds; Tail = $tail }
  Write-Host ("{0,-6} {1,-32} exit={2} {3}ms" -f $status, $name, $code, $sw.ElapsedMilliseconds)
}

$summary = [pscustomobject]@{
  generatedAt = (Get-Date).ToString('o')
  total = $rows.Count
  pass = @($rows | Where-Object Status -eq 'PASS').Count
  fail = @($rows | Where-Object Status -eq 'FAIL').Count
  timeout = @($rows | Where-Object Status -eq 'TIMEOUT').Count
  rows = $rows
}
$json = Join-Path $qa 'regression-summary.json'
$summary | ConvertTo-Json -Depth 5 | Set-Content -Path $json -Encoding UTF8
Write-Host ''
Write-Host ("TOTAL={0} PASS={1} FAIL={2} TIMEOUT={3}" -f $summary.total, $summary.pass, $summary.fail, $summary.timeout)
Write-Host ("JSON -> {0}" -f $json)
if ($summary.fail -gt 0 -or $summary.timeout -gt 0) { exit 1 } else { exit 0 }

