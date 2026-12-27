# Runs only the test binary from prepare.cjs, in a generated workspace.
param (
  [ValidatePattern('^[a-zA-Z0-9_-]+$')][string]$Label = 'smoke',
  [ValidatePattern('^[a-zA-Z0-9_-]+$')][string]$Profile = 'test',
  [ValidatePattern('^[a-zA-Z0-9_-]+$')][string]$Case = 'smoke',
  [int]$TimeoutSec = 240,
  [switch]$Resources,
  [switch]$Retainers,
  [switch]$LiveUi,
  [switch]$Baseline,
  [ValidateSet('history','medium','board1g','board10g')][string]$WaveInput = 'history',
  [ValidateSet('A','B','C','CS','D')][string]$WavePath = 'A',
  [ValidateRange(1,10000)][int]$WaveFrames = 360,
  [switch]$KeepProfile
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
. (Join-Path $PSScriptRoot 'storage.ps1')
Assert-WorkbenchSpace $root 22GB
$work = Join-Path $root '.tmp-workbench'
$exe = Join-Path $work 'bin\dig-writer-bench.exe'
if ($Baseline) {
  $exe = Join-Path $work 'bin\baseline.exe'
  # The original performance baseline predates the overview and label panel.
  if ($Case -like 'graphswitch*' -or $Case -eq 'pdftargetbefore') {
    $exe = Join-Path $work 'bin\graph-pre6d5.exe'
  }
  # Same assets as baseline.exe, rebuilt with the collectGarbage diagnostic.
  if (($Case -in 'soak','soaktrial','retention','sessions','sessiontrial','codeload','codemini','codegiant','dirprofile','pdfwidepair') -and (Test-Path -LiteralPath (Join-Path $work 'bin\baseline-live.exe'))) { $exe = Join-Path $work 'bin\baseline-live.exe' }
}
$seed = Join-Path $work 'fixtures'
$gitTest = $Case -in 'gitscope','gitcheck'
$demo = $Case -like 'guide*' -or $Case -in 'atlasflow','patchbefore','patchcheck','patchmemory'
if ($demo -or $gitTest) { $seed = Join-Path $root 'docs\example\Atlas' }
$dir = Join-Path $work "results\$Label"
$data = Get-WorkbenchProfileDirectory $root $Profile
$workspace = Join-Path $data 'AtlasProject'
if ($gitTest) { $workspace = Join-Path $data 'ScopeRepo\AtlasProject' }
if (!(Test-Path "$seed\Atlas.md") -or !(Test-Path -LiteralPath $exe)) { throw 'Prepare the app and fixtures first' }
if (Test-Path -LiteralPath $dir) { throw "Output already exists: $dir" }
if (Get-Process -Name 'dig-writer-bench','baseline','baseline-live','graph-pre6d5' -ErrorAction SilentlyContinue) { throw 'Another benchmark is running' }
$chatLab = $null
$attachLab = $null
$simProcess = $null
$simEndpoint = $null
$memoryProbe = $null
$waveInfo = $null
$p = $null
$previous = @{}
foreach ($key in @(
  'APPDATA','DIGWRITER_AI_TOOLS_SRC','DIGWRITER_BILI_DIR','DSH_HOME',
  'DW_BENCH_CONFIG','DW_BENCH_DATA','DW_BENCH_OUT','DW_BENCH_RETAINERS',
  'DW_BENCH_SCRIPT','DW_BENCH_UI','HOME','LOCALAPPDATA','DIGWRITER_HDL_ROOT',
  'TEMP','TMP','USER','USERNAME',
  'USERPROFILE','WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'
)) {
  $previous[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
}
$discard = !$KeepProfile
try {
$data = New-WorkbenchProfile $root $Profile
New-Item -ItemType Directory -Force -Path $dir, "$data\Local", "$data\Roaming", "$data\Home", "$data\Temp", "$data\DSH" | Out-Null
$runnerStatus=Join-Path $dir 'runner.state'
[IO.File]::WriteAllText($runnerStatus, 'pending')
if (!(Test-Path -LiteralPath $workspace)) {
  node -e "const fs=require('node:fs'),p=require('node:path');fs.cpSync(process.argv[1],process.argv[2],{recursive:true,filter:s=>!p.basename(s).startsWith('.')})" $seed $workspace
  if ($LASTEXITCODE) { throw 'Fixture copy failed' }
  if ($demo) {
    # Hide repository metadata outside the demonstration project.
    git -C $workspace -c init.templateDir= init --quiet --initial-branch=atlas
    if ($LASTEXITCODE) { throw 'Unable to isolate the demonstration repository' }
  }
}
if ($gitTest) {
  node "$PSScriptRoot\git-fixture.cjs" $workspace
  if ($LASTEXITCODE) { throw 'Unable to create nested Git fixture' }
}
if($Case -like 'guidehwprofile*'){
  $py = Join-Path $work 'interop-venv\Scripts\python.exe'
  if(!(Test-Path -LiteralPath $py)){throw 'Missing private profiler environment'}
  if($Case -ne 'guidehwprofileidle'){
    $waveInfo=node "$PSScriptRoot\wave-input.cjs" $WaveInput | ConvertFrom-Json
    if(!$waveInfo -or $LASTEXITCODE){throw 'Unable to prepare test wave'}
    $ram=([long](Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory)*1KB
    $estimate=if($WavePath -in 'A','B'){[long]$waveInfo.bytes*4+512MB}else{1300MB}
    if($ram -lt ($estimate+3GB)){
      [IO.File]::WriteAllText("$dir\skip.json",(@{reason="estimated memory plus 3 GiB reserve exceeds free RAM";available=$ram;estimate=$estimate;path=$WavePath;inputId=$WaveInput}|ConvertTo-Json))
      throw 'Skipped per memory guard'
    }
    $source=Join-Path $work "wave-fixtures-v1\$WaveInput.vcd"
    $null=New-Item -ItemType HardLink -Path "$workspace\benchmark.vcd" -Target $source
  }
}
if($Case -like 'guidehwtrace*'){
  foreach($file in 'capture.vcd','capture.fst'){
    Copy-Item -LiteralPath (Join-Path $root "docs\example\Protocols\$file") -Destination (Join-Path $workspace $file)
  }
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'trace-edge.vcd') -Destination (Join-Path $workspace 'trace-edge.vcd')
}
if($Case -eq 'guidehwdeviceadapter'){
  $py=Join-Path $work 'interop-venv\Scripts\python.exe'
  if(!(Test-Path -LiteralPath $py)){throw 'Missing adapter test interpreter'}
  Copy-Item -LiteralPath (Join-Path $root 'sdk\devices\pcie_adapter.py') -Destination $workspace
  [IO.File]::WriteAllText((Join-Path $workspace 'adapter.json'),(@{python=$py}|ConvertTo-Json -Compress))
}
if($Case -eq 'guidehwtracereader'){
  $py=Join-Path $work 'interop-venv\Scripts\python.exe'
  if(!(Test-Path -LiteralPath $py)){throw 'Missing private test interpreter'}
  foreach($name in 'reference.py','atlas.json'){
    Copy-Item -LiteralPath (Join-Path $root "sdk\trace\$name") -Destination $workspace
  }
  [IO.File]::WriteAllText((Join-Path $workspace 'reader.json'),(@{python=$py}|ConvertTo-Json -Compress))
}
if($Case -eq 'guidehwtraceagent'){
  $info=node "$PSScriptRoot\wave-input.cjs" board1g | ConvertFrom-Json
  if($LASTEXITCODE -or $info.bytes -ne 1GB){throw 'Need a 1 GiB benchmark fixture'}
  $null=New-Item -ItemType HardLink -Path "$workspace\shared.vcd" -Target "$work\wave-fixtures-v1\board1g.vcd"
}
if($Case -eq 'guidehwtracefsm'){
  foreach($file in 'monitor.sv','monitor.vcd'){
    Copy-Item -LiteralPath (Join-Path $root "docs\example\StateMachine\$file") -Destination (Join-Path $workspace $file)
  }
}
if($Case -eq 'guidehwtools'){
  $tools = Join-Path $work 'interop-venv\Scripts'
  $spec = [ordered]@{ jedi=(Join-Path $tools 'jedi-language-server.exe'); debugpy=(Join-Path $tools 'debugpy-adapter.exe'); python=(Join-Path $tools 'python.exe') }
  foreach ($program in $spec.Values) { if(!(Test-Path -LiteralPath $program -PathType Leaf)) {throw 'Missing private language tool environment'} }
  [IO.File]::WriteAllText((Join-Path $workspace 'tools.json'), ($spec|ConvertTo-Json -Compress))
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'attach-test.py') -Destination (Join-Path $workspace 'attach-test.py')
  $attachLab = Start-Process -FilePath $spec.python -ArgumentList '-I','-Xfrozen_modules=off','attach-test.py' -WorkingDirectory $workspace -WindowStyle Hidden -PassThru -RedirectStandardError "$dir\attach-errors.log" -RedirectStandardOutput "$dir\attach-output.log"
}
if($Case -eq 'guidehwsdk'){
  Copy-Item -LiteralPath (Join-Path $root 'sdk\atlas-monitor\atlas-monitor.dwpanel') -Destination (Join-Path $workspace 'atlas-monitor.dwpanel')
}
if ($Case -in 'guidegit','patchbefore','patchcheck','patchmemory') {
  $patchArgs=@()
  if ($Case -ne 'guidegit') { $patchArgs+='--patch' }
  node "$PSScriptRoot\guide-repo.cjs" $workspace @patchArgs
  if ($LASTEXITCODE) { throw 'Cannot prepare the guide repository' }
}
if ($Case -like 'ownership*') {
  foreach ($folder in @('board-a','board-b','board-c','board-d')) {
    $assets=Join-Path $workspace "$folder\assets"
    New-Item -ItemType Directory -Path $assets -Force | Out-Null
    Copy-Item -LiteralPath "$root\src-tauri\icons\icon.png" -Destination "$assets\image-113.png"
  }
}
if ($Case -like 'ownershiplabels*') {
  foreach ($name in @('Signal.pdf','Reserved.pdf')) {
    Copy-Item -LiteralPath "$workspace\Atlas.pdf" -Destination "$workspace\board-a\$name"
  }
}
$checkPoints=$null
if ($Case -eq 'pdfrealgeometry') {
  $points = node "$PSScriptRoot\label-geometry.cjs" --fixture $workspace
  if ($LASTEXITCODE) { throw 'Real PDF fixture not available. Check schematic-data.cjs.' }
  $checkPoints=[string]$points
}
if ($Case -like 'pdftarget*') {
  node "$PSScriptRoot\target-fixture.cjs" $workspace
  if ($LASTEXITCODE) { throw 'PDF target fixture failed' }
}
if ($Case -in 'navpanes','navcheck') {
  node "$PSScriptRoot\fixtures.cjs" --bookmark
  if ($LASTEXITCODE) { throw 'Unable to prepare PDF bookmarks' }
  Copy-Item -LiteralPath (Join-Path $work 'Booklet.pdf') -Destination "$workspace\Booklet.pdf"
}
if ($Case -in 'pdfwide','pdfwidestd','pdfwidepair','pdfinput') {
  $sheet = Join-Path $work 'Backplane.pdf'
  if (!(Test-Path -LiteralPath $sheet)) { node "$PSScriptRoot\fixtures.cjs" --wide-sheet }
  Copy-Item -LiteralPath $sheet -Destination "$workspace\Backplane.pdf"
}
if ($Case -in 'regload','reglarge','regkeys','regui','space','regprofile') {
  if ($Case -in 'reglarge','regkeys','regprofile') { node "$PSScriptRoot\register-fixture.cjs" $workspace --large }
  else { node "$PSScriptRoot\register-fixture.cjs" $workspace }
  if ($LASTEXITCODE) { throw 'Register fixture failed' }
}
if ($Case -eq 'studio') {
  $repo = Join-Path $workspace 'SkillTest'
  $fixture = Join-Path $repo 'nested\calc'
  New-Item -Type Directory -Force -Path $fixture | Out-Null
  Set-Content -LiteralPath (Join-Path $fixture 'SKILL.md') -Encoding ascii -Value "---`nname: workbench-probe`ndescription: example`n---`nReview test data."
  git -C $repo init -q
  git -C $repo add nested
  git -C $repo -c core.hooksPath=NUL -c user.name=Atlas -c user.email=qa@example.invalid -c commit.gpgsign=false commit -qm test
  if ($LASTEXITCODE) { throw 'Unable to prepare isolated test skills' }
}
if ($Case -like 'graphswitch*') {
  node "$PSScriptRoot\graph-switch.cjs" $workspace $Case
  if ($LASTEXITCODE) { throw 'Graph switch fixture failed' }
}
if ($Case -like 'guidehwprofilemix*'){Copy-Item -LiteralPath (Join-Path $work 'fixtures\Routing.pdf') -Destination $workspace}
if ($Case -like 'guidehwprofilemix*' -or $Case -in 'guidehwprofilelifemix','guidehwprofilelifefull', 'guidehwprofilecontrol','guidehwprofilestress','hovergraph','sashsweep','sashprofile','guidelargegraph','graphstress','graphwide','graphlite','graphui','graphlocation','graphmodes','graphdamage','graphdetail','graphphysics','graphmedium','graphtrace','gallery') {
  node "$PSScriptRoot\graph-fixture.cjs" $workspace $(if ($Case -in 'hovergraph','sashsweep','sashprofile','graphwide','graphtrace') { '--wide' } elseif ($Case -in 'graphui','graphlocation') { '--picker' } elseif ($Case -eq 'graphdamage') { '--damage' })
  if ($LASTEXITCODE) { throw 'Graph fixture failed' }
}
if ($Case -in 'terminal','termsplit','termflow','termsoak','gallery') { Copy-Item -LiteralPath "$PSScriptRoot\terminal-fixture.cjs" -Destination "$workspace\Lab.cjs" }
if ($Case -like 'hdl*' -or $Case -eq 'gallery') {
  node "$PSScriptRoot\hdl-fixture.cjs" $workspace $(if ($Case -eq 'hdlscale') { '1400' } else { '240' }) $(if ($Case -eq 'hdlcompat') { 'oversize' } else { 'regular' })
  if ($LASTEXITCODE) { throw 'HDL fixture failed' }
}
if ($Case -like 'guidehwprofilelife*' -or $Case -in 'guidehwprofilecycle','guidehwprofilestress','guidehwprofiletrial','soak','soaktrial','retention','sessions','sessiontrial','sessionfill','sessionopen','sessionhorde','sessionmany','sessioncrash','switchrisk','projectguards','rootsteps','rootdiag') {
  $peer = Join-Path $data 'TestPeer'
  if (!(Test-Path -LiteralPath $peer)) {
    node -e "const fs=require('node:fs'),p=require('node:path');fs.cpSync(process.argv[1],process.argv[2],{recursive:true,filter:s=>!p.basename(s).startsWith('.')});fs.appendFileSync(p.join(process.argv[2],'Atlas.md'),'\n\nSecond workspace.\n')" $seed $peer
    if ($LASTEXITCODE) { throw 'Peer fixture failed' }
  }
}
if ($Case -in 'treesize','dirprofile') {
  node "$PSScriptRoot\tree-fixture.cjs" $workspace
  if ($LASTEXITCODE) { throw 'Tree fixture failed' }
}
if ($Case -in 'pdflife') { Copy-Item -LiteralPath "$work\Analog.pdf" -Destination "$workspace\Analog.pdf" }
$env:DW_BENCH_RETAINERS = $null
if ($Retainers) {
  if ($Case -ne 'retention' -or $Baseline) { throw 'Snapshot requires -Case retention and the current bench binary' }
  $env:DW_BENCH_RETAINERS = 'yes'
}
if($Case -like 'guidehwprofilelife*' -or $Case -in 'guidehwprofilecycle','guidehwprofiletrial','guidehwprofilestress'){
  $peer=Join-Path $data 'TestPeer'
  if(!(Test-Path -LiteralPath "$peer\benchmark.vcd")){
    $null=New-Item -ItemType HardLink -Path "$peer\benchmark.vcd" -Target (Join-Path $work "wave-fixtures-v1\$WaveInput.vcd")
  }
}
$env:DW_BENCH_OUT = $dir
$env:DW_BENCH_DATA = $data
$env:DW_BENCH_SCRIPT = Join-Path $PSScriptRoot 'probe.js'
if ($Case -like 'guide*') {
  $probe = [IO.File]::ReadAllText($env:DW_BENCH_SCRIPT)
  $chapters = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'gallery.js'))
  if($Case -like 'guidehw*'){
    $chapters += [Environment]::NewLine + [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'engineering.js'))
    if($Case -like 'guidehwprofile*'){
      $chapters += [Environment]::NewLine + [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'wave-profile.js'))
    }
  }
  if (!$probe.Contains('// inject gallery here')) { throw 'Missing gallery slot' }
  $env:DW_BENCH_SCRIPT = Join-Path $data 'current-gallery.js'
  [IO.File]::WriteAllText($env:DW_BENCH_SCRIPT, $probe.Replace('// inject gallery here', $chapters))
}
$env:DW_BENCH_UI = $null
if ($LiveUi) {
  if ($Baseline) { throw 'Cannot override the UI of the baseline' }
  node (Join-Path $PSScriptRoot 'prepare.cjs') --ui
  if ($LASTEXITCODE) { throw 'Unable to prepare UI' }
  $env:DW_BENCH_UI = Join-Path $work 'app\ui'
}
if ($Case -eq 'vcsflow') {
  if (!$env:DW_VCS_LAB -or !$env:VCS -or !$env:SIMV) {throw 'Run vcs-live.py to establish the isolated session.'}
  foreach ($file in @('Makefile','rtl.f','tb.sv','capture.sv','capture_gate.sv')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "vcs\$file") -Destination (Join-Path $workspace $file) -Force
  }
  $hash=[System.Security.Cryptography.SHA256]::Create()
  try {
    $bytes=[IO.File]::ReadAllBytes((Join-Path $PSScriptRoot 'vcs\Makefile'))
    $checkPoints=[BitConverter]::ToString($hash.ComputeHash($bytes)).Replace('-','')
  } finally { $hash.Dispose() }
}
if($Case -in 'guidehwmodel','guidehwattach','guidehwproject','guidehwprojectrestore'){
  $env:DIGWRITER_HDL_ROOT=Join-Path $env:LOCALAPPDATA 'DigWriterTools\msys64'
}
if($Case -eq 'guidehwattach'){
  $example=Join-Path $workspace 'DigWriter-Sim'
  $null=New-Item -ItemType Directory -Path $example
  foreach($name in 'Makefile','model.cpp','debug_dut.sv','session.py'){
    Copy-Item -LiteralPath (Join-Path $root "sdk\simulation\$name") -Destination $example
  }
  $bash=Join-Path $env:DIGWRITER_HDL_ROOT 'usr\bin\bash.exe'
  $prior=@($env:MSYSTEM,$env:CHERE_INVOKING,$env:HOME)
  Push-Location -LiteralPath $example
  try{
    $env:MSYSTEM='UCRT64';$env:CHERE_INVOKING='1';$env:HOME='/home/digwriter'
    & $bash -lc 'make dw-model 2>&1' >"$dir\test-model.log"
    if($LASTEXITCODE -or !(Test-Path -LiteralPath 'obj_dw\Vdw.exe')){throw 'Failed to build independent test model'}
  }finally{
    Pop-Location
    $env:MSYSTEM,$env:CHERE_INVOKING,$env:HOME=$prior
  }
  $launch=New-Object System.Diagnostics.ProcessStartInfo
  $launch.FileName=Join-Path $env:DIGWRITER_HDL_ROOT 'ucrt64\bin\python.exe'
  $launch.Arguments='-I -B session.py --listen obj_dw/Vdw.exe'
  $launch.WorkingDirectory=$example
  $launch.UseShellExecute=$false
  $launch.RedirectStandardOutput=$true
  $launch.CreateNoWindow=$true
  $launch.WindowStyle=[System.Diagnostics.ProcessWindowStyle]::Hidden
  $simProcess=[Diagnostics.Process]::Start($launch)
  $line=$simProcess.StandardOutput.ReadLineAsync()
  if(!$line.Wait(20000) -or !$line.Result){throw 'No control endpoint from the temporary test model'}
  $simEndpoint=ConvertFrom-Json -InputObject $line.Result
  if(!$simEndpoint.port -or !$simEndpoint.key){throw 'Simulation adapter startup error'}
}
if ($Case -in 'ideflow','vcsflow') {
  $tools = Join-Path $env:LOCALAPPDATA 'DigWriterTools\msys64'
  if (Test-Path -LiteralPath "$tools\usr\bin\make.exe") {
    $env:Path = "$tools\ucrt64\bin;$tools\usr\bin;" + $env:Path
    $env:MSYSTEM = 'UCRT64'
  }
}
$env:LOCALAPPDATA = "$data\Local"
$env:APPDATA = "$data\Roaming"
$env:USERPROFILE = "$data\Home"
$env:USERNAME = 'Atlas Lab'
$env:USER = $env:USERNAME
$env:HOME = "$data\Home"
$env:DSH_HOME = "$data\DSH"
$env:TEMP = "$data\Temp"
$env:TMP = $env:TEMP
$env:DIGWRITER_BILI_DIR = Join-Path $root 'src-tauri\resources\billion-context'
$env:DIGWRITER_AI_TOOLS_SRC = Join-Path $root 'src-tauri\resources\ai-tools'
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--disable-backgrounding-occluded-windows --disable-background-timer-throttling --disable-renderer-backgrounding'
$modelPort = 0
if ($Case -in 'guideassistant','aimodel','aigallery','hdlassistant','aitools','aiquality','ainative','aisoak') {
  $portFile = Join-Path $dir ('port-' + [guid]::NewGuid().ToString('N') + '.txt')
  $nodePath = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
  $fixture = Join-Path $PSScriptRoot 'chat-lab.cjs'
  Set-Content -Encoding ASCII -LiteralPath "$data\dsh.cmd" -Value ('@echo off' + [Environment]::NewLine + '"'+$nodePath+'" "'+$fixture+'" --dsh')
  $chatLab = Start-Process -FilePath $nodePath -WindowStyle Hidden -ArgumentList ('"'+$fixture+'" "'+$portFile+'" '+$PID) -PassThru -RedirectStandardError "$dir\lab.log"
  for ($i=0; $i -lt 120 -and !$modelPort; $i++) {
    Start-Sleep -Milliseconds 50
    if (Test-Path -LiteralPath $portFile) { $modelPort = [int](Get-Content -Raw -LiteralPath $portFile) }
  }
  if (!$modelPort) { throw 'Unable to start local model fixture' }
}
Assert-WorkbenchSpace $root
$env:DW_BENCH_CONFIG = @{simEndpoint=$simEndpoint;waveInfo=$waveInfo;wavePath=$WavePath;waveFrames=$WaveFrames;points=$checkPoints;retain=[bool]$Retainers;modelPort=$modelPort;dsh=("$data\dsh.cmd");label=$Label; scenario=$Case; root=$workspace; start=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()} | ConvertTo-Json -Depth 5 -Compress
$p = Start-Process -FilePath $exe -WorkingDirectory $workspace -WindowStyle Hidden -PassThru -RedirectStandardError "$dir\stderr.log" -RedirectStandardOutput "$dir\stdout.log"
$processHandle = $p.Handle
if($Case -like 'guidehwprofile*'){
  $memoryProbe=Start-Process -FilePath $py -ArgumentList '-I',('"'+$PSScriptRoot+'\wave-memory.py"'),$p.Id,('"'+$dir+'\memory.ndjson"') -WorkingDirectory $work -WindowStyle Hidden -PassThru -RedirectStandardError "$dir\monitor.err" -RedirectStandardOutput "$dir\monitor.log"
}
$clock = [Diagnostics.Stopwatch]::StartNew()
$samples = @()
while (!$p.WaitForExit(2000)) {
  Assert-WorkbenchSpace $root
  if ($clock.Elapsed.TotalSeconds -gt $TimeoutSec) {
    $p.Kill()
    throw "Benchmark exceeded $TimeoutSec s. Inspect $dir"
  }
  if (!$Resources) { continue }
  $processes = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" -Property ProcessId,ParentProcessId)
  $ids = @($p.Id)
  for ($i=0; $i -lt 4; $i++) {
    $ids += @($processes | Where-Object { $_.ParentProcessId -in $ids -and $_.ProcessId -notin $ids } | ForEach-Object { $_.ProcessId })
  }
  $gpu = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -Property Name,UtilizationPercentage -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match '^pid_(\d+)_.*engtype_3D$' -and [int]$Matches[1] -in $ids })
  if ($p.HasExited) { break }
  $active = @(Get-Process -Id $ids -ErrorAction SilentlyContinue)
  $perProcess = @{}
  foreach ($running in $active) {
    $perProcess[$running.Id.ToString()] = $running.CPU
  }
  $samples += [pscustomobject]@{
    byId = $perProcess
    processors = [Environment]::ProcessorCount
    ms = $clock.ElapsedMilliseconds
    processes = $active.Count
    cpuSec = ($active | Measure-Object -Property CPU -Sum).Sum
    gpu3dMaxPct = ($gpu | Measure-Object -Property UtilizationPercentage -Maximum).Maximum
    privateBytes = ($active | Measure-Object -Property PrivateMemorySize64 -Sum).Sum
    workingSetBytes = ($active | Measure-Object -Property WorkingSet64 -Sum).Sum
  }
}
if ($Resources) { $samples | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 "$dir\resources.json" }
if ($p.ExitCode -ne 0 -or !(Test-Path "$dir\report.json")) { throw "Test app exited $($p.ExitCode) without completion, inspect $dir" }
$report = Get-Content "$dir\report.json" -Encoding UTF8 -Raw | ConvertFrom-Json
if (!$report.complete) { throw "Incomplete test: $($report.error)" }
if ($report.errors.Count) { throw "Uncaught exception in test. $($report.errors[0])" }
if ($Case -in 'importdesk','importguard','importbefore') {
  if(Get-ChildItem -LiteralPath $workspace -Filter '.digwriter-*.tmp' -Force -File) {
    throw 'A staged file was left in the import directory'
  }
  if ($Case -eq 'importdesk') {
    $copies=@(Get-ChildItem -LiteralPath $workspace -Filter 'Capture *.pdf' -File)
    if($copies.Count -ne 2 -or $copies[0].Length -ne $report.incoming.pdfBytes -or
        (Get-FileHash -LiteralPath $copies[0].FullName -Algorithm SHA256).Hash -ne
        (Get-FileHash -LiteralPath $copies[1].FullName -Algorithm SHA256).Hash) {
      throw 'Expected two identical large PDFs from distinct import paths'
    }
  }
}
$elapsed=$clock.ElapsedMilliseconds

} finally {
  foreach ($key in $previous.Keys) {
    [Environment]::SetEnvironmentVariable($key, $previous[$key], 'Process')
  }
  if ($p -and !$p.HasExited) { $p.Kill(); $null = $p.WaitForExit(5000) }
  if ($chatLab -and !$chatLab.HasExited) { $chatLab.Kill(); $null = $chatLab.WaitForExit(5000) }
  if ($attachLab -and !$attachLab.HasExited -and !$attachLab.WaitForExit(1500)) { $attachLab.Kill(); $null=$attachLab.WaitForExit(5000) }
  if($simProcess -and !$simProcess.HasExited -and !$simProcess.WaitForExit(2000)){
    $target=Join-Path $workspace 'DigWriter-Sim\obj_dw\Vdw.exe'
    $children=Get-CimInstance Win32_Process -Filter ('ParentProcessId='+$simProcess.Id)
    foreach($c in $children){
      if($c.ExecutablePath -eq $target){ Stop-Process -Id $c.ProcessId -ErrorAction SilentlyContinue }
    }
    if(!$simProcess.HasExited){$simProcess.Kill();$null=$simProcess.WaitForExit(3000)}
  }
  if($memoryProbe -and !$memoryProbe.HasExited -and !$memoryProbe.WaitForExit(3000)){$memoryProbe.Kill();$null=$memoryProbe.WaitForExit(1000)}
  if ($discard) { Remove-WorkbenchProfile $root $Profile }
}
# Successful UI checks alone do not prove that the profile was released.
[IO.File]::WriteAllText($runnerStatus, "complete")
Write-Output "$Label OK, $elapsed ms. See $dir\report.json"
