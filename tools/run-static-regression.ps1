# TechWriter 静态回归全量跑批（tools/test-*.js，30 套；只读产品代码）
#
# 用途：qa 在每次修复后跑一遍，输出每套 PASS/FAIL/超时；作为「不破坏既有行为」的静态门禁。
# 说明：
#   - 不需要 WebView2 / 网络（个别用例自带假 Tauri 后端或本地 server；若因环境失败会显式标注）。
#   - 本脚本只写 .tmp-build/qa/regression/ 下的日志与 JSON；不改任何产品文件。
#   - 用法（仓库根目录）：pwsh -ExecutionPolicy Bypass -File tools\run-static-regression.ps1
param(
  [int]$TimeoutSec = 120,
  [string[]]$Only = @()
)
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$qa = Join-Path $root '.tmp-build\qa'
$outDir = Join-Path $qa 'regression'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$env:NODE_PATH = Join-Path $root '.tools\node_modules'
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { Write-Error 'node.exe not found in PATH'; exit 2 }

$files = Get-ChildItem (Join-Path $root 'tools') -Filter 'test-*.js' | Sort-Object Name
if ($Only.Count -gt 0) { $files = $files | Where-Object { $Only -contains $_.Name } }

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
  $psi.EnvironmentVariables['NODE_PATH'] = $env:NODE_PATH
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $timedOut = $false
  try {
    $p = [System.Diagnostics.Process]::Start($psi)
    if (-not $p.WaitForExit($TimeoutSec * 1000)) {
      $timedOut = $true
      try { $p.Kill() } catch { }
      try { $p.WaitForExit(5000) | Out-Null } catch { }
    }
    $stdout = $p.StandardOutput.ReadToEnd()
    $stderr = $p.StandardError.ReadToEnd()
    $code = if ($timedOut) { -1 } else { $p.ExitCode }
  } catch {
    $stdout = ''
    $stderr = 'spawn error: ' + $_.Exception.Message
    $code = -2
  }
  $sw.Stop()
  Set-Content -Path $log -Value ($stdout + "`n[stderr]`n" + $stderr) -Encoding UTF8
  $status = if ($timedOut) { 'TIMEOUT' } elseif ($code -eq 0) { 'PASS' } else { 'FAIL' }
  $tail = (($stdout -split "`n") | Where-Object { $_ -match 'PASS=|FAIL=|SUITES=|全部通过|通过|failed' } | Select-Object -Last 2) -join ' | '
  if ($tail.Length -gt 220) { $tail = $tail.Substring($tail.Length - 220) }
  $rows += [pscustomobject]@{ Suite = $name; Status = $status; ExitCode = $code; Ms = $sw.ElapsedMilliseconds; Tail = $tail }
  Write-Host ("{0,-6} {1,-32} exit={2} {3}ms" -f $status, $name, $code, $sw.ElapsedMilliseconds)
}

$summary = [pscustomobject]@{
  generatedAt = (Get-Date).ToString('o')
  total = $rows.Count
  pass = ($rows | Where-Object Status -eq 'PASS').Count
  fail = ($rows | Where-Object Status -eq 'FAIL').Count
  timeout = ($rows | Where-Object Status -eq 'TIMEOUT').Count
  rows = $rows
}
$json = Join-Path $qa 'regression-summary.json'
$summary | ConvertTo-Json -Depth 5 | Set-Content -Path $json -Encoding UTF8
Write-Host ''
Write-Host ("TOTAL={0} PASS={1} FAIL={2} TIMEOUT={3}" -f $summary.total, $summary.pass, $summary.fail, $summary.timeout)
Write-Host ("JSON -> {0}" -f $json)
if ($summary.fail -gt 0 -or $summary.timeout -gt 0) { exit 1 } else { exit 0 }
