# Opt-in test for a host already verified by the operator. Read-only by default,
# no profile persistence and no passwords in arguments, files or child env.
param(
  [Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9._:-]*$')][string]$ServerName,
  [Parameter(Mandatory)][string]$UserName,
  [ValidateRange(1,65535)][int]$Port=22,
  [ValidatePattern('^[a-zA-Z0-9_-]+$')][string]$Label='live',
  [switch]$WithDisplay,
  [switch]$WithVivado,
  [switch]$GuiChecks,
  [switch]$TemporaryService
)
$ErrorActionPreference='Stop'
if($WithVivado -and $GuiChecks){throw 'Use separate private displays for Vivado and toolkit checks'}
if($WithVivado -or $GuiChecks){$WithDisplay=$true}
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).ProviderPath
. (Join-Path $PSScriptRoot 'storage.ps1')
Assert-WorkbenchSpace $root 28GB
$results=Join-Path $root ".tmp-workbench\results\$Label"
if(Test-Path -LiteralPath $results){throw 'Choose a new results label'}
$hostEntry=if($Port -eq 22){$ServerName}else{'['+$ServerName+']:'+$Port}
$known=Join-Path $env:USERPROFILE '.ssh\known_hosts'
if (!(Test-Path -LiteralPath $known -PathType Leaf)) {throw 'Verify the host key independently and pin it in OpenSSH first'}
$ed=@(& ssh-keygen.exe -F $hostEntry -f $known |Where-Object {$_ -match '^[^#@]\S*\s+ssh-ed25519\s'})
if($LASTEXITCODE -or $ed.Count -ne 1){throw 'A unique pinned ED25519 key is required'}
$line=$ed[0]| & ssh-keygen.exe -l -f -
if($LASTEXITCODE -or $line -notmatch ' (SHA256:[A-Za-z0-9+/]+) '){throw 'Cannot read pinned ED25519 fingerprint'}
$fingerprint=$Matches[1]
$manifest=Join-Path $root 'src-tauri\Cargo.toml'
$build=& cargo test --locked --offline --no-run --bin dig-writer --manifest-path $manifest --message-format json
if($LASTEXITCODE){throw 'Native test build failed'}
$bins=@(foreach($raw in $build){
  $item=$raw |ConvertFrom-Json
  if($item.reason -eq 'compiler-artifact' -and $item.profile.test -and $item.target.name -eq 'dig-writer' -and $item.executable){$item.executable}
})
if($bins.Count -ne 1){throw 'Missing or ambiguous test binary'}
if($TemporaryService -and $WithDisplay){throw 'Select one live test mode'}
$test=if($TemporaryService){'real_host_temporary_service'}elseif($WithDisplay){'real_host_x11_forwarding_e2e'}else{'real_host_readonly_ssh_sftp'}
$id='hs-'+[guid]::NewGuid().ToString('N').Substring(0,10)
$dir=New-WorkbenchProfile $root $id
try {
  $psi=[System.Diagnostics.ProcessStartInfo]::new()
  $psi.FileName=$bins[0]
  $psi.Arguments="--ignored --exact ssh::live::$test --test-threads=1 --nocapture"
  $psi.CreateNoWindow=$true
  $psi.UseShellExecute=$false
  $psi.RedirectStandardInput=$true
  $psi.RedirectStandardOutput=$true
  $psi.RedirectStandardError=$true
  $psi.WorkingDirectory=$dir
  $envs=$psi.EnvironmentVariables
  $envs.Remove('DIGWRITER_X11_E2E_PASS')
  $envs.Remove('DIGWRITER_X11_E2E_GUI_CHECKS')
  $envs.Remove('DIGWRITER_X11_E2E_SWING')
  if($GuiChecks){
    $envs['DIGWRITER_X11_E2E_GUI_CHECKS']='1'
    $javac=Get-Command javac.exe -ErrorAction SilentlyContinue
    if ($javac) {
      & $javac.Source -g:none -source 8 -target 8 -d $dir (Join-Path $PSScriptRoot 'DisplayCheck.java')
      if ($LASTEXITCODE) {throw 'Unable to compile Swing display fixture'}
      $envs['DIGWRITER_X11_E2E_SWING']='1'
    }
  }
  $envs.Remove('DIGWRITER_X11_E2E_VIVADO')
  if($WithVivado){$envs['DIGWRITER_X11_E2E_VIVADO']='1'}
  $envs['DIGWRITER_X11_E2E_HOST']=$ServerName
  $envs['DIGWRITER_X11_E2E_PORT']=[string]$Port
  $envs['DIGWRITER_X11_E2E_USER']=$UserName
  $envs['DIGWRITER_X11_E2E_FINGERPRINT']=$fingerprint
  $envs['DIGWRITER_X11_E2E_STDIN']='1'
  $envs.Remove('DIGWRITER_X11_E2E_TEMP_SERVICE')
  if ($TemporaryService) {$envs['DIGWRITER_X11_E2E_TEMP_SERVICE']='1'}
  $envs['TEMP']=$dir
  $envs['TMP']=$dir
  $value=Read-Host 'SSH password for the approved test host' -AsSecureString
  if (!$value.Length){throw 'No password supplied'}
  try {
    $p=[System.Diagnostics.Process]::Start($psi)
    $stdout=$p.StandardOutput.ReadToEndAsync()
    $stderr=$p.StandardError.ReadToEndAsync()
    $secret=[System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($value)
    try {
      $bytes=[Text.Encoding]::UTF8.GetBytes([System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($secret))
      $stream=$p.StandardInput.BaseStream
      $stream.Write($bytes,0,$bytes.Length)
      $stream.WriteByte(10)
      $stream.Flush()
    } finally {
      [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($secret)
      if($bytes){[Array]::Clear($bytes,0,$bytes.Length)}
      $p.StandardInput.Close()
    }
  } finally {$value.Dispose()}
  if (!$p.WaitForExit(150000)){$p.Kill();$null=$p.WaitForExit(5000);throw 'Live test timed out'}
  $log=$stdout.GetAwaiter().GetResult()
  $errors=$stderr.GetAwaiter().GetResult()
  if($p.ExitCode -ne 0 -or $log -notmatch 'DW_LIVE_RESULT (\{[^\r\n]+\})'){
    # Never print the endpoint, remote stdout, fingerprint or authentication input.
    $why=($errors -split '[\r\n]'|Where-Object {$_ -match '^(Host key|SSH or SFTP|SFTP |Unexpected echo|Display query|X11 |Start the test display|No password|Private display failed|Service check failed|Service check panicked|Pending temporary cleanup|Session missing|Unexpected persistent state)' }|Select-Object -First 1)
    if ($why) {throw ($why -split ':')[0]}
    throw 'Live check did not finish. No result saved.'
  }
  $summary=$Matches[1]|ConvertFrom-Json
  if(!$summary.hostVerified -or $summary.storedCredentials -or $summary.metadataMs.Count -ne 12 -or $summary.echoMs.Count -ne 12){throw 'Invalid live test data'}
  if ($TemporaryService -and (!$summary.service.cleanup -or !$summary.service.isolatedHome -or !$summary.service.displayMs)){
    throw 'Temporary operation incomplete'
  }
  if ($WithDisplay -and (!$summary.xdpyinfoMs -or !$summary.terminal.xdpyinfo -or $summary.terminal.forwardedShells -ne 2)){throw 'Missing interactive display measurement'}
  if ($WithVivado -and !$summary.terminal.vivadoGui){throw 'Missing Vivado GUI verification'}
  New-Item -ItemType Directory -Path $results -Force|Out-Null
  $summary|ConvertTo-Json -Depth 4|Set-Content -LiteralPath (Join-Path $results 'summary.json') -Encoding UTF8
  Write-Output 'Host key, SSH command, SFTP metadata and clean disconnect verified'
  if ($WithDisplay){Write-Output 'X11 display query verified'}
  if ($TemporaryService){Write-Output 'Verified temporary Linux service, readback, conflict, terminal, X11, shutdown and cleanup'}
}finally{
  if ($p -and !$p.HasExited){$p.Kill();$null=$p.WaitForExit(5000)}
  if(Test-Path -LiteralPath (Join-Path $dir 'pending-test.txt')) {
    Write-Warning "Temporary cleanup unconfirmed, preserving the run identifier in test profile $id"
  } else {
    Remove-WorkbenchProfile $root $id
  }
}
