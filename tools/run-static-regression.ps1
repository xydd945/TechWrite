# TechWriter 闈欐€佸洖褰掑叏閲忚窇鎵癸紙tools/test-*.js锛?0 濂楋紱鍙浜у搧浠ｇ爜锛?#
# 鐢ㄩ€旓細qa 鍦ㄦ瘡娆′慨澶嶅悗璺戜竴閬嶏紝杈撳嚭姣忓 PASS/FAIL/瓒呮椂锛涗綔涓恒€屼笉鐮村潖鏃㈡湁琛屼负銆嶇殑闈欐€侀棬绂併€?# 璇存槑锛?#   - 涓嶉渶瑕?WebView2 / 缃戠粶锛堜釜鍒敤渚嬭嚜甯﹀亣 Tauri 鍚庣鎴栨湰鍦?server锛涜嫢鍥犵幆澧冨け璐ヤ細鏄惧紡鏍囨敞锛夈€?#   - 鏈剼鏈彧鍐?.tmp-build/qa/regression/ 涓嬬殑鏃ュ織涓?JSON锛涗笉鏀逛换浣曚骇鍝佹枃浠躲€?#   - 鐢ㄦ硶锛堜粨搴撴牴鐩綍锛夛細pwsh -ExecutionPolicy Bypass -File tools\run-static-regression.ps1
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
  }
  $sw.Stop()
  Set-Content -Path $log -Value ($stdout + "`n[stderr]`n" + $stderr) -Encoding UTF8
  $status = if ($timedOut) { 'TIMEOUT' } elseif ($code -eq 0) { 'PASS' } else { 'FAIL' }
  $tail = (($stdout -split "`n") | Where-Object { $_ -match 'PASS=|FAIL=|SUITES=|鍏ㄩ儴閫氳繃|閫氳繃|failed' } | Select-Object -Last 2) -join ' | '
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

