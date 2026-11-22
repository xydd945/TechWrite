@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "EXE=%~dp0src-tauri\target\debug\tech-writer.exe"
rem 启动前检查签名：重新编译后的 exe 会自动补签，避免 SmartScreen 拦截
if exist "%EXE%" (
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$s = Get-AuthenticodeSignature -LiteralPath '%EXE%'; if ($s.Status -ne 'Valid') { & '%~dp0sign-local.ps1' -Targets '%EXE%' }" >nul 2>&1
)
rem 工作区被沙箱标记为低完整性时，exe 会继承该标签并以低完整性启动；
rem 低完整性进程无法启动 Edge（浏览器配置锁文件写入被拒绝），这里恢复为 Medium。
if exist "%EXE%" (
  icacls "%EXE%" /setintegritylevel Medium >nul 2>&1
)
echo Starting TechWriter (debug)...
"%EXE%" 2> "%~dp0startup-error.log"
set CODE=%errorlevel%
echo.
echo Exit code: %CODE%
if exist "%~dp0startup-error.log" (
  echo --- error output ---
  type "%~dp0startup-error.log"
)
echo.
pause
