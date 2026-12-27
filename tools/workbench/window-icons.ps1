# Check only the isolated benchmark executable. Never start the installed desktop app.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MarkInspect {
 public delegate bool Handler(IntPtr window,IntPtr state);
 [DllImport("user32.dll")] public static extern bool EnumWindows(Handler fn,IntPtr data);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
 [DllImport("user32.dll",EntryPoint="SendMessageTimeoutW")] static extern IntPtr SendMessageTimeout(IntPtr hwnd,int msg,int param,IntPtr l,int flags,int timeout,out IntPtr ret);
 public static IntPtr Find(int pid,int size){
   IntPtr icon=IntPtr.Zero;
   EnumWindows((h,k)=>{
     uint current;GetWindowThreadProcessId(h,out current);
     if(current==pid){
        SendMessageTimeout(h,0x007f,size,IntPtr.Zero,2,240,out icon);
        if(icon!=IntPtr.Zero)return false;
     }
     return true;
   },IntPtr.Zero);
   return icon;
 }
}
'@
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$runner=Join-Path $PSScriptRoot 'run.ps1'
$binary=(Resolve-Path -LiteralPath (Join-Path $root '.tmp-workbench\bin\dig-writer-bench.exe')).Path
$label='icon-'+[guid]::NewGuid().ToString('N').Substring(0,10)
$ref=New-Object Drawing.Bitmap (Join-Path $root 'src-tauri\icons\window.png')
$passed=$false
if(Get-Process dig-writer-bench -ErrorAction SilentlyContinue) {throw 'Run this test without other WebView test sessions.'}
$task=Start-Process -FilePath powershell.exe -WindowStyle Hidden -PassThru -ArgumentList @(
  '-NoProfile','-ExecutionPolicy','Bypass','-File',('"{0}"' -f $runner),
  '-Case','sashnative','-Label',$label,'-Profile',$label,'-LiveUi')
try {
  for($tick=0;$tick -lt 300 -and !$task.HasExited;$tick++){
    Start-Sleep -Milliseconds 100
    $proc=Get-Process -Name 'dig-writer-bench' -ErrorAction SilentlyContinue | Where-Object Path -eq $binary | Select-Object -First 1
    if(!$proc){continue}
    $big=[MarkInspect]::Find($proc.Id,1)
    $small=[MarkInspect]::Find($proc.Id,0)
    if($big -eq [IntPtr]::Zero -or $small -eq [IntPtr]::Zero){continue}
    foreach($handle in @($big,$small)){
      $icon=[Drawing.Icon]::FromHandle($handle)
      $image=$icon.ToBitmap()
      try {
        if ($image.Width -ne $ref.Width -or $image.Height -ne $ref.Height) {throw 'Unexpected HICON size'}
        $diff=0
        for($y=0;$y -lt $image.Height;$y++){
          for($x=0;$x -lt $image.Width;$x++){
            $expected=$ref.GetPixel($x,$y)
            $actual=$image.GetPixel($x,$y)
            # Ignore RGB rounding at partially transparent antialiased edges.
            if ([Math]::Abs([int]$actual.A-[int]$expected.A) -gt 2 -or
                ($expected.A -eq 255 -and $expected.ToArgb() -ne $actual.ToArgb())) {$diff++}
          }
        }
        if ($diff -gt 0){throw "Unexpected icon at $diff pixels"}
      } finally { $image.Dispose() }
    }
    $passed=$true
    break
  }
} finally {
  $ref.Dispose()
  $task.WaitForExit()
}
if (!$passed -or $task.ExitCode -ne 0){throw 'The test did not observe both shell icons on a working window.'}
Write-Output 'ICON_BIG and ICON_SMALL match the embedded 64px DigWriter mark.'
